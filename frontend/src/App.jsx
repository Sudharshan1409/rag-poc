import { useState } from "react";
import axios from "axios";
import "./App.css";

function App() {
  // CONFIGURATION
  const API_BASE = " https://h23fgwswh2.execute-api.ap-south-1.amazonaws.com"; // <--- REPLACE THIS WITH YOUR API URL (No /generate at end)

  const [useCase, setUseCase] = useState("Inspection");
  const [selectedFile, setSelectedFile] = useState(null);
  const [uploadedFileName, setUploadedFileName] = useState("");

  const [status, setStatus] = useState("idle"); // idle, uploading, generating, success, error
  const [result, setResult] = useState(null);
  const [errorLogs, setErrorLogs] = useState("");

  const handleFileSelect = (e) => {
    if (e.target.files && e.target.files[0]) {
      setSelectedFile(e.target.files[0]);
      setUploadedFileName(""); // Reset previous upload
      setStatus("idle");
    }
  };

  const handleProcess = async () => {
    try {
      setErrorLogs("");

      // 1. UPLOAD PHASE
      let targetFileName = uploadedFileName;

      if (selectedFile && !uploadedFileName) {
        setStatus("uploading");
        console.log("Step 1: Getting Presigned URL...");

        // A. Get URL
        const presignRes = await axios.post(`${API_BASE}/upload`, {
          fileName: selectedFile.name,
          fileType: selectedFile.type,
        });

        const { uploadUrl, key } = presignRes.data;

        // B. Upload to S3
        console.log("Step 2: Uploading binary to S3...", uploadUrl);
        await axios.put(uploadUrl, selectedFile, {
          headers: { "Content-Type": selectedFile.type },
        });

        targetFileName = key;
        setUploadedFileName(key);
        console.log("Upload Complete:", key);
      } else if (!targetFileName) {
        // Fallback if they just typed a name manually (testing)
        targetFileName = "Auma_Matic_Instruction.pdf";
      }

      // 2. GENERATION PHASE
      setStatus("generating");
      console.log("Step 3: Triggering Generation for:", targetFileName);

      // Need bucket name? The backend now defaults, or we can fetch it.
      // For this demo, let's rely on the backend finding the bucket or passing a placeholder if logic allows.
      // Note: In the generation-handler, we defaulted bucketName if missing.

      const genRes = await axios.post(`${API_BASE}/generate`, {
        useCase: useCase,
        fileName: targetFileName,
        bucketName: "industrility-docs-290452190657-ap-south-1",
      });

      setResult(genRes.data);
      setStatus("success");
    } catch (err) {
      console.error(err);
      setStatus("error");
      setErrorLogs(err.response?.data?.error || err.message || "Unknown Error");
    }
  };

  return (
    <div
      style={{
        padding: "2rem",
        maxWidth: "800px",
        margin: "0 auto",
        fontFamily: "sans-serif",
      }}
    >
      <h1>Industrility GenAI Generator</h1>

      <div
        style={{
          marginBottom: "20px",
          padding: "20px",
          border: "1px solid #ccc",
          borderRadius: "8px",
        }}
      >
        <h3>1. Configuration</h3>

        {/* Use Case Selection */}
        <div style={{ marginBottom: "15px" }}>
          <label
            style={{
              display: "block",
              marginBottom: "5px",
              fontWeight: "bold",
            }}
          >
            Select Use Case:
          </label>
          <select
            value={useCase}
            onChange={(e) => setUseCase(e.target.value)}
            style={{ width: "100%", padding: "8px" }}
          >
            <option value="Inspection">Inspection Checklist (Excel)</option>
            <option value="WorkInstructions">Work Instructions (Word)</option>
          </select>
        </div>

        {/* File Upload */}
        <div style={{ marginBottom: "15px" }}>
          <label
            style={{
              display: "block",
              marginBottom: "5px",
              fontWeight: "bold",
            }}
          >
            Upload Manual (PDF):
          </label>
          <input
            type="file"
            accept="application/pdf"
            onChange={handleFileSelect}
            style={{ marginBottom: "10px" }}
          />
          {uploadedFileName && (
            <span style={{ color: "green", marginLeft: "10px" }}>
              ✅ Uploaded
            </span>
          )}
        </div>

        {/* Action Button */}
        <button
          onClick={handleProcess}
          disabled={
            status === "uploading" || status === "generating" || !selectedFile
          }
          style={{
            width: "100%",
            padding: "12px",
            backgroundColor:
              status === "uploading" || status === "generating"
                ? "#ccc"
                : "#007bff",
            color: "white",
            border: "none",
            borderRadius: "4px",
            fontSize: "16px",
            fontWeight: "bold",
            cursor: "pointer",
          }}
        >
          {status === "idle" && "Upload & Generate"}
          {status === "uploading" && "Uploading to S3..."}
          {status === "generating" && "AI Processing (This takes ~30s)..."}
          {status === "success" && "Generate Again"}
          {status === "error" && "Retry"}
        </button>
      </div>

      {/* Error Display */}
      {status === "error" && (
        <div
          style={{
            color: "red",
            padding: "10px",
            backgroundColor: "#ffe6e6",
            borderRadius: "5px",
          }}
        >
          <strong>Error:</strong> {errorLogs}
        </div>
      )}

      {/* Success Result */}
      {status === "success" && result && (
        <div
          style={{
            marginTop: "20px",
            padding: "20px",
            backgroundColor: "#e9ffe9",
            border: "1px solid #00aa00",
            borderRadius: "8px",
            textAlign: "center",
          }}
        >
          <h2>🎉 Document Ready!</h2>
          <p>
            Generated a <strong>{result.fileType.toUpperCase()}</strong> file
            based on <strong>{useCase}</strong>.
          </p>

          <a
            href={result.downloadUrl}
            target="_blank"
            rel="noreferrer"
            style={{
              display: "inline-block",
              marginTop: "10px",
              padding: "15px 30px",
              backgroundColor: "#28a745",
              color: "white",
              textDecoration: "none",
              fontWeight: "bold",
              borderRadius: "5px",
              fontSize: "18px",
            }}
          >
            Download {result.fileType === "xlsx" ? "Excel" : "Word"} File
          </a>

          {result.itemsFound && (
            <p style={{ marginTop: "10px", color: "#666" }}>
              Extracted {result.itemsFound} items from the manual.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export default App;
