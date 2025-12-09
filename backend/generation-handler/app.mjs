import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import {
  BedrockRuntimeClient,
  InvokeModelCommand,
} from "@aws-sdk/client-bedrock-runtime";
import { Pinecone } from "@pinecone-database/pinecone";
import gremlin from "gremlin";
import ExcelJS from "exceljs";
import { Document, Packer, Paragraph, TextRun, HeadingLevel } from "docx";

// --- SETUP CLIENTS ---
const s3Client = new S3Client();
const bedrockClient = new BedrockRuntimeClient({
  region: process.env.AWS_REGION,
});
const pinecone = new Pinecone({ apiKey: process.env.PINECONE_API_KEY });

// Gremlin Setup
const traversal = gremlin.process.AnonymousTraversalSource.traversal;
const DriverRemoteConnection = gremlin.driver.DriverRemoteConnection;
const __ = gremlin.process.statics;

// Configuration
const EMBEDDING_MODEL = "amazon.titan-embed-text-v2:0";
const CLAUDE_MODEL = "anthropic.claude-3-sonnet-20240229-v1:0";
const INDEX_NAME = "industrility-docs";

export const lambdaHandler = async (event) => {
  console.log("Generator invoked:", JSON.stringify(event));

  // Connect to Neptune (Logic DB)
  const neptuneUrl = `wss://${process.env.NEPTUNE_ENDPOINT}:${process.env.NEPTUNE_PORT}/gremlin`;
  const dc = new DriverRemoteConnection(neptuneUrl, {});
  const g = traversal().withRemote(dc);

  try {
    const body = JSON.parse(event.body || "{}");
    // Normalize inputs
    const useCase = (body.useCase || "General").trim();
    const fileName = body.fileName || "ALL"; // Default to searching everything if not specified
    const targetBucket = body.bucketName || "industrility-docs-placeholder";

    console.log(`[Step 1] Querying Neptune for UseCase: '${useCase}'...`);

    // --- STEP 1: LOGIC (Get Prompt & Format) ---
    // We project two values: the 'text' of the prompt and the 'format'
    const promptRes = await g
      .V()
      .has("UseCase", "name", useCase)
      .out("hasPrompt")
      .project("text", "format")
      .by(__.values("text"))
      // If 'format' property is missing, coalesce defaults it to 'xlsx'
      .by(__.values("format").fold().coalesce(__.unfold(), __.constant("xlsx")))
      .next();

    const systemPrompt = promptRes.value?.text || "Summarize the document.";
    const fmt = promptRes.value?.format || "xlsx";

    console.log(
      `[Step 1] Prompt: "${systemPrompt.substring(0, 30)}..." | Format: ${fmt}`,
    );

    // --- STEP 2: RETRIEVAL (RAG with Pinecone) ---
    console.log(`[Step 2] Generating embedding for query...`);
    const vec = await getEmbedding(systemPrompt + " " + useCase);

    const index = pinecone.index(INDEX_NAME, process.env.PINECONE_INDEX_HOST);

    // Dynamic Filtering: Support Single File or All Files
    const queryParams = {
      vector: vec,
      topK: 8, // Increase context window slightly
      includeMetadata: true,
    };

    if (fileName && fileName !== "ALL") {
      queryParams.filter = { source: fileName };
      console.log(`[Step 2] Filtering search by source file: ${fileName}`);
    } else {
      console.log(`[Step 2] Searching across ALL documents.`);
    }

    const searchResults = await index.query(queryParams);
    const contextText = searchResults.matches
      .map((m) => m.metadata.text)
      .join("\n---\n");

    if (!contextText.trim()) {
      console.warn("⚠️ No relevant context found in Vector DB.");
    }

    // --- STEP 3: GENERATION (Claude 3) ---
    console.log(`[Step 3] Asking Claude...`);
    const finalPrompt = `
        You are an industrial technical assistant. 
        
        TASK: ${systemPrompt}
        
        CONTEXT FROM MANUALS:
        ${contextText}
        
        INSTRUCTIONS:
        1. Base your answer ONLY on the provided context.
        2. Return the output STRICTLY as a JSON Array of objects.
        3. Do not include any conversational text like "Here is the JSON". Start with '[' and end with ']'.
        4. If the format requires a table, use keys like "Item", "Action", "Frequency".
        5. If the format requires document sections, use keys like "Section", "Content".
        `;

    const llmRaw = await invokeClaude(finalPrompt);
    console.log("Raw LLM Response snippet:", llmRaw.substring(0, 100));

    // Parse using robust helper (handles "Here is the json..." prefixes)
    const data = parseJsonFromLLM(llmRaw);

    // --- STEP 4: FORMATTING (Excel or Word) ---
    let buffer;
    let contentType;
    let ext;

    if (fmt === "docx") {
      console.log("[Step 4] Generating DOCX file...");
      buffer = await generateWord(data, useCase);
      contentType =
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
      ext = "docx";
    } else {
      console.log("[Step 4] Generating XLSX file...");
      buffer = await generateExcel(data, useCase);
      contentType =
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
      ext = "xlsx";
    }

    // --- STEP 5: DELIVERY (S3 Upload & Presign) ---
    const outputKey = `generated/${useCase.replace(/\s+/g, "_")}_${Date.now()}.${ext}`;
    console.log(`[Step 5] Uploading to ${targetBucket}/${outputKey}`);

    await s3Client.send(
      new PutObjectCommand({
        Bucket: targetBucket,
        Key: outputKey,
        Body: buffer,
        ContentType: contentType,
      }),
    );

    const downloadUrl = await getSignedUrl(
      s3Client,
      new GetObjectCommand({ Bucket: targetBucket, Key: outputKey }),
      { expiresIn: 900 }, // Link valid for 15 mins
    );

    return {
      statusCode: 200,
      body: JSON.stringify({
        message: "Success",
        fileType: ext,
        downloadUrl: downloadUrl,
        itemsFound: data.length,
      }),
    };
  } catch (e) {
    console.error("❌ Generator Failed:", e);
    return { statusCode: 500, body: JSON.stringify({ error: e.message }) };
  } finally {
    await dc.close();
  }
};

// ==========================================
// HELPERS
// ==========================================

// Robust JSON Parser (Fixes "Unexpected token H" errors)
function parseJsonFromLLM(text) {
  try {
    return JSON.parse(text);
  } catch (e) {
    const start = text.indexOf("[");
    const end = text.lastIndexOf("]");
    if (start !== -1 && end !== -1) {
      const jsonPart = text.substring(start, end + 1);
      return JSON.parse(jsonPart);
    }
    throw new Error(
      "Could not extract JSON array from LLM response. Raw: " + text,
    );
  }
}

// Excel Generator
async function generateExcel(data, sheetName) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheetName);

  if (data.length > 0) {
    // Auto-generate columns from JSON keys
    ws.columns = Object.keys(data[0]).map((k) => ({
      header: k.charAt(0).toUpperCase() + k.slice(1),
      key: k,
      width: 30,
    }));
    ws.addRows(data);
  }
  return await wb.xlsx.writeBuffer();
}

// Word Generator
async function generateWord(data, title) {
  const children = [
    new Paragraph({ text: title, heading: HeadingLevel.TITLE }),
    new Paragraph({ text: "" }), // Spacer
  ];

  data.forEach((item) => {
    // Iterate through all keys in the JSON object
    Object.entries(item).forEach(([k, v]) => {
      children.push(
        new Paragraph({
          children: [
            new TextRun({ text: `${k}: `, bold: true }),
            new TextRun({ text: String(v) }),
          ],
        }),
      );
    });
    children.push(new Paragraph({ text: "" })); // Spacer
  });

  return await Packer.toBuffer(new Document({ sections: [{ children }] }));
}

// Bedrock: Embedding
async function getEmbedding(text) {
  const res = await bedrockClient.send(
    new InvokeModelCommand({
      modelId: EMBEDDING_MODEL,
      contentType: "application/json",
      accept: "application/json",
      body: JSON.stringify({ inputText: text }),
    }),
  );
  return JSON.parse(new TextDecoder().decode(res.body)).embedding;
}

// Bedrock: Claude 3
async function invokeClaude(prompt) {
  const res = await bedrockClient.send(
    new InvokeModelCommand({
      modelId: CLAUDE_MODEL,
      contentType: "application/json",
      accept: "application/json",
      body: JSON.stringify({
        anthropic_version: "bedrock-2023-05-31",
        max_tokens: 4096,
        messages: [{ role: "user", content: prompt }],
      }),
    }),
  );
  return JSON.parse(new TextDecoder().decode(res.body)).content[0].text;
}
