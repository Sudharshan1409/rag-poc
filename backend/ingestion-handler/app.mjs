import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";
import {
  BedrockRuntimeClient,
  InvokeModelCommand,
} from "@aws-sdk/client-bedrock-runtime";
import { Pinecone } from "@pinecone-database/pinecone";
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { PDFParse } from "pdf-parse"; // v2 Import

const s3Client = new S3Client();
const bedrockClient = new BedrockRuntimeClient({
  region: process.env.AWS_REGION,
});
const pinecone = new Pinecone({ apiKey: process.env.PINECONE_API_KEY });

const EMBEDDING_MODEL_ID = "amazon.titan-embed-text-v2:0";
const INDEX_NAME = "industrility-docs";

export const lambdaHandler = async (event) => {
  console.log("🚀 [START] Ingestion");
  try {
    const bucketName = event.Records[0].s3.bucket.name;
    const key = decodeURIComponent(
      event.Records[0].s3.object.key.replace(/\+/g, " "),
    );

    console.log(`Downloading ${key}`);
    const response = await s3Client.send(
      new GetObjectCommand({ Bucket: bucketName, Key: key }),
    );
    const pdfBuffer = await streamToBuffer(response.Body);

    console.log("Parsing PDF...");
    const parser = new PDFParse({ data: pdfBuffer });
    const result = await parser.getText();
    const rawText = result.text;
    await parser.destroy();

    if (!rawText.trim()) return { statusCode: 400, body: "No text found" };

    const splitter = new RecursiveCharacterTextSplitter({
      chunkSize: 1000,
      chunkOverlap: 200,
    });
    const docs = await splitter.createDocuments([rawText]);
    console.log(`Split into ${docs.length} chunks.`);

    const vectors = [];
    for (let i = 0; i < docs.length; i++) {
      const text = docs[i].pageContent.replace(/\n/g, " ");
      const embedding = await getEmbedding(text);
      vectors.push({
        id: `${key}_chunk_${i}`,
        values: embedding,
        metadata: { source: key, text: text, chunkIndex: i },
      });
    }

    const index = pinecone.index(INDEX_NAME, process.env.PINECONE_INDEX_HOST);
    const batchSize = 100;
    for (let i = 0; i < vectors.length; i += batchSize) {
      await index.upsert(vectors.slice(i, i + batchSize));
    }

    return {
      statusCode: 200,
      body: JSON.stringify({ message: "Success", chunks: vectors.length }),
    };
  } catch (err) {
    console.error(err);
    return { statusCode: 500, body: err.message };
  }
};

async function getEmbedding(text) {
  const res = await bedrockClient.send(
    new InvokeModelCommand({
      modelId: EMBEDDING_MODEL_ID,
      contentType: "application/json",
      accept: "application/json",
      body: JSON.stringify({ inputText: text }),
    }),
  );
  return JSON.parse(new TextDecoder().decode(res.body)).embedding;
}

async function streamToBuffer(stream) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    stream.on("data", (chunk) => chunks.push(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(Buffer.concat(chunks)));
  });
}

