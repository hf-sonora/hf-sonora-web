// Orígenes que pueden llamar al API y subir PDFs a S3.
export const ORIGINS =
  $app.stage === "production"
    ? ["https://hackersfounders.mx"]
    : ["https://hackersfounders.mx", "http://localhost:4321"];
