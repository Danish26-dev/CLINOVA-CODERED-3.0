// Verifies a Vertex AI model actually responds in the configured project/region
// before we bake it in as the default. Run: node scripts/check-vertex-model.mjs <model-id>
import { GoogleGenAI } from "@google/genai";

const project = process.env.GOOGLE_CLOUD_PROJECT || "voyagehack-2";
const location = process.env.GOOGLE_CLOUD_LOCATION || "asia-south1";
const model = process.argv[2] || "gemini-2.5-flash";

const ai = new GoogleGenAI({ vertexai: true, project, location });

try {
  const res = await ai.models.generateContent({
    model,
    contents: "Reply with exactly: OK",
  });
  console.log(`PASS - model "${model}" in ${project}/${location} responded:`, JSON.stringify(res.text));
} catch (err) {
  console.error(`FAIL - model "${model}" in ${project}/${location}:`, err?.message || err);
  process.exit(1);
}
