# Industrility-GenAI

This project is a full-stack application that leverages a Retrieval-Augmented Generation (RAG) workflow to generate documents based on user-provided PDFs.

## Architecture Overview

The application consists of a React-based frontend and a serverless backend built on AWS.

### Frontend

The frontend is a single-page application built with React and Vite. It provides a user interface for:
- Selecting a use case.
- Uploading a PDF document.
- Initiating the document generation process.
- Downloading the generated document.

### Backend

The backend is an AWS SAM application that orchestrates a serverless workflow. The main components are:

-   **AWS Lambda Functions**:
    -   `UploadFunction`: Generates a pre-signed S3 URL for secure file uploads.
    -   `IngestionFunction`: Triggered by a file upload to S3. It parses the PDF, generates vector embeddings using Amazon Bedrock, and stores them in a Pinecone index.
    -   `LogicFunction`: Interacts with an Amazon Neptune graph database.
    -   `GenerationFunction`: The core of the RAG workflow. It queries the Pinecone index and Neptune database for context, uses this context to prompt a generative model in Amazon Bedrock, and saves the generated document (Excel or Word) to S3.
-   **AWS S3**: Used for storing the uploaded PDFs and the generated documents.
-   **AWS API Gateway**: Exposes the Lambda functions as a RESTful API for the frontend.
-   **Amazon Neptune**: A graph database used for storing and querying connected data.
-   **Amazon Bedrock**: Used for generating text embeddings and for the final document generation.
-   **Pinecone**: A vector database used for efficient similarity search on the document embeddings.

## Data Flow

1.  The frontend requests a pre-signed URL from the `UploadFunction`.
2.  The frontend uploads the selected PDF file directly to the S3 bucket using the pre-signed URL.
3.  The S3 upload triggers the `IngestionFunction`.
4.  The `IngestionFunction` processes the PDF, creates vector embeddings from the text, and stores them in Pinecone.
5.  The frontend calls the `/generate` endpoint, invoking the `GenerationFunction`.
6.  The `GenerationFunction` retrieves relevant information from Pinecone (and potentially Neptune via the `LogicFunction`), generates the document using Amazon Bedrock, and saves it to S3.
7.  The `GenerationFunction` returns a download link for the generated file to the frontend.

## Technologies Used

-   **Frontend**: React, Vite, Axios
-   **Backend**: AWS SAM, AWS Lambda (Node.js), AWS S3, AWS API Gateway, Amazon Neptune, Amazon Bedrock, Pinecone

## Setup and Installation

### Prerequisites

-   Node.js
-   AWS SAM CLI
-   An AWS account with configured credentials
-   A Pinecone account and API key

### Backend Deployment

1.  Navigate to the `backend` directory.
2.  Install the dependencies for each Lambda function.
3.  Set up the required environment variables (e.g., Pinecone API key, Bedrock model IDs).
4.  Run `sam build`.
5.  Run `sam deploy --guided`.

### Frontend Setup

1.  Navigate to the `frontend` directory.
2.  Run `npm install`.
3.  Create a `.env` file and add the API Gateway endpoint URL.
4.  Run `npm run dev`.

## Usage

1.  Open the application in your browser.
2.  Select a use case from the dropdown menu.
3.  Click "Choose File" and select a PDF document.
4.  Click "Process" to start the document generation.
5.  Once the process is complete, a "Download" button will appear. Click it to download the generated document.
