import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const s3Client = new S3Client({ region: process.env.AWS_REGION });

export const lambdaHandler = async (event) => {
  console.log("Upload Request:", JSON.stringify(event));

  // Allow CORS headers
  const headers = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };

  try {
    const body = JSON.parse(event.body || "{}");
    const fileName = body.fileName;
    const fileType = body.fileType; // e.g., application/pdf

    if (!fileName || !fileType) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ message: "Missing fileName or fileType" }),
      };
    }

    // Get Bucket Name from Env (or infer it if not set, but Env is better)
    // Ideally we pass this in template.yaml
    const bucketName = process.env.DOCUMENT_BUCKET;

    const key = fileName; // We keep original name, or prepend folder like `uploads/${fileName}`

    const command = new PutObjectCommand({
      Bucket: bucketName,
      Key: key,
      ContentType: fileType,
    });

    // Generate URL valid for 5 minutes
    const uploadUrl = await getSignedUrl(s3Client, command, { expiresIn: 300 });

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({ uploadUrl, key }),
    };
  } catch (err) {
    console.error(err);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ message: err.message }),
    };
  }
};
