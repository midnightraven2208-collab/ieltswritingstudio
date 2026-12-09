import "dotenv/config";
import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI, Type } from "@google/genai";
import {
  EXAMINER_DISCLAIMER,
  EXAMINER_SYSTEM_INSTRUCTION,
  REWRITE_FEEDBACK_SYSTEM_INSTRUCTION,
  buildEvaluationPrompt,
  buildRewriteFeedbackPrompt,
  runEssayPrechecks,
} from "./src/services/gemini/evaluationPrompt";
import {
  EssayEvaluationSchema,
  RewriteFeedbackSchema,
  findFabricatedQuotes,
  sanitizeEvaluationQuotes,
} from "./src/services/gemini/evaluationSchema";
import type {
  ExaminerCriterionKey,
  ExaminerTaskType,
} from "./src/types/studio";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === "production";

interface TransformRequestBody {
  sentence?: unknown;
  targetBand?: unknown;
}

function getAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY") {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "32kb" }));

  app.get("/api/health", (_req, res) => {
    const aiConfigured = Boolean(getAiClient());
    res.json({ ok: true, aiAvailable: aiConfigured });
  });

  app.post("/api/transform-sentence", async (req, res) => {
    const body = (req.body ?? {}) as TransformRequestBody;
    const rawSentence = typeof body.sentence === "string" ? body.sentence.trim() : "";
    const targetBand = typeof body.targetBand === "string" ? body.targetBand.trim() : "7.5";

    if (rawSentence.length < 6 || rawSentence.length > 420) {
      res.status(400).json({
        error: "Please enter a sentence between 6 and 420 characters.",
        code: "INVALID_INPUT",
      });
      return;
    }

    const allowedBands = new Set(["6.5", "7.5", "9.0"]);
    const band = allowedBands.has(targetBand) ? targetBand : "7.5";

    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({
        error: "Gemini AI service is currently unavailable in this environment.",
        code: "AI_UNAVAILABLE",
      });
      return;
    }

    try {
      const prompt = `You are a calm, encouraging IELTS Academic Writing mentor.
Rewrite the user's sentence to reflect an illustrative Band ${band} IELTS Academic style while preserving the EXACT original meaning.
Do not make it pompous, artificially ornate, or unnecessarily long. Focus on lexical precision, natural collocation, grammatical control, and logical flow.

User's original sentence:
"${rawSentence}"

Return JSON matching the schema:
- rewrittenSentence: the full rewritten sentence.
- segments: break the rewrittenSentence into ordered segments (including spaces and punctuation so concatenating every segment.text reproduces rewrittenSentence cleanly). Mark changed/upgraded phrases with category "vocabulary", "grammar", or "structure", and unchanged filler/words with "unchanged". For every non-"unchanged" segment, provide a concise, specific explanation of WHY this single choice elevates clarity or band-style control.
- vocabularyNote: 1-2 plain-language sentences explaining the lexical choices made.
- grammarNote: 1-2 plain-language sentences explaining the grammatical improvements.
- structureNote: 1-2 plain-language sentences explaining the clause flow and cohesion.
- mentorEncouragement: one warm, grounded sentence reminding the writer what improved.`;

      const response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: prompt,
        config: {
          systemInstruction:
            "You are an IELTS Academic Writing specialist. Produce natural, human-sounding academic English. Never exaggerate or invent facts not present in the original sentence. Keep explanations concise, warm, and free of jargon.",
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              rewrittenSentence: { type: Type.STRING },
              segments: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    text: { type: Type.STRING },
                    category: {
                      type: Type.STRING,
                      enum: ["unchanged", "vocabulary", "grammar", "structure"],
                    },
                    explanation: { type: Type.STRING },
                  },
                  required: ["text", "category", "explanation"],
                },
              },
              vocabularyNote: { type: Type.STRING },
              grammarNote: { type: Type.STRING },
              structureNote: { type: Type.STRING },
              mentorEncouragement: { type: Type.STRING },
            },
            required: [
              "rewrittenSentence",
              "segments",
              "vocabularyNote",
              "grammarNote",
              "structureNote",
              "mentorEncouragement",
            ],
          },
        },
      });

      const rawText = (response.text ?? "").trim();
      if (!rawText) {
        res.status(502).json({
          error: "Gemini returned an empty response. Please try again.",
          code: "EMPTY_RESPONSE",
        });
        return;
      }

      const parsed = JSON.parse(rawText);
      res.json({
        mode: "ai",
        targetBand: band,
        originalSentence: rawSentence,
        disclaimer: "AI estimate for practice, not an official IELTS result.",
        result: parsed,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown upstream error";
      const status =
        message.includes("403") || message.includes("PERMISSION_DENIED") || message.includes("API_KEY")
          ? 503
          : message.includes("429") || message.includes("RESOURCE_EXHAUSTED")
            ? 429
            : 502;
      res.status(status).json({
        error:
          status === 429
            ? "The AI service is temporarily busy. Please wait a moment and retry."
            : status === 503
              ? "Gemini AI is unavailable right now."
              : "Could not complete the transformation right now. Please retry.",
        code: status === 503 ? "AI_UNAVAILABLE" : "UPSTREAM_ERROR",
      });
    }
  });

  app.post("/api/brainstorm", async (req, res) => {
    const body = (req.body ?? {}) as {
      promptTitle?: unknown;
      promptText?: unknown;
      track?: unknown;
      answers?: {
        economic?: unknown;
        tenYear?: unknown;
        example?: unknown;
      };
    };

    const promptTitle =
      typeof body.promptTitle === "string" ? body.promptTitle.trim() : "";
    const promptText =
      typeof body.promptText === "string" ? body.promptText.trim() : "";
    const track = typeof body.track === "string" ? body.track.trim() : "task2";
    const economic =
      typeof body.answers?.economic === "string"
        ? body.answers.economic.trim()
        : "";
    const tenYear =
      typeof body.answers?.tenYear === "string"
        ? body.answers.tenYear.trim()
        : "";
    const example =
      typeof body.answers?.example === "string"
        ? body.answers.example.trim()
        : "";

    if (!promptText) {
      res.status(400).json({
        error: "Prompt details are required to build a brainstorming web.",
        code: "INVALID_INPUT",
      });
      return;
    }

    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({
        error: "Gemini AI service is currently unavailable in this environment.",
        code: "AI_UNAVAILABLE",
      });
      return;
    }

    try {
      const prompt = `You are a calm IELTS Writing coach helping a student brainstorm BEFORE they write.
Task track: ${track}
Prompt title: ${promptTitle}
Task prompt: "${promptText}"

Student's quick 30-second notes:
1) Who benefits or loses money: "${economic || "(left blank)"}"
2) What could happen in 10 years: "${tenYear || "(left blank)"}"
3) Realistic example: "${example || "(left blank)"}"

Build a brainstorming web built from their ideas and the task prompt.
CRITICAL RULES:
- Every item MUST be a short phrase (max 12 words) or a short guiding question.
- NEVER write full sentences, full paragraphs, or a model essay.
- Keep everything grounded, practical, and easy to adapt in the student's own voice.

Return JSON with:
- arguments: 3 to 4 short phrases or questions supporting a clear angle.
- counterArguments: 2 to 3 short phrases or questions showing nuance or the opposing view (for Task 1 data/letters, frame as key contrasts or practical constraints).
- examples: 2 to 3 concise realistic examples (short noun phrases, not paragraphs).
- vocabulary: 5 to 6 useful topic collocations or precise single words.`;

      const response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: prompt,
        config: {
          systemInstruction:
            "You are an IELTS brainstorming mentor. Output only concise phrases, guiding questions, and collocations—never full paragraphs or essays.",
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              arguments: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              counterArguments: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              examples: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              vocabulary: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
            required: [
              "arguments",
              "counterArguments",
              "examples",
              "vocabulary",
            ],
          },
        },
      });

      const rawText = (response.text ?? "").trim();
      if (!rawText) {
        res.status(502).json({
          error: "Gemini returned an empty response. Please try again.",
          code: "EMPTY_RESPONSE",
        });
        return;
      }

      const parsed = JSON.parse(rawText);
      res.json({
        mode: "ai",
        web: parsed,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unknown upstream error";
      const status =
        message.includes("403") ||
        message.includes("PERMISSION_DENIED") ||
        message.includes("API_KEY")
          ? 503
          : message.includes("429") || message.includes("RESOURCE_EXHAUSTED")
            ? 429
            : 502;
      res.status(status).json({
        error:
          status === 429
            ? "The AI service is temporarily busy. Please retry shortly."
            : status === 503
              ? "Gemini AI is unavailable right now."
              : "Could not build the brainstorming web right now. Please retry.",
        code: status === 503 ? "AI_UNAVAILABLE" : "UPSTREAM_ERROR",
      });
    }
  });

  app.post("/api/word-explain", async (req, res) => {
    const body = (req.body ?? {}) as { term?: unknown; context?: unknown };
    const term = typeof body.term === "string" ? body.term.trim() : "";
    const context = typeof body.context === "string" ? body.context.trim() : "";

    if (term.length < 2 || term.length > 80) {
      res.status(400).json({
        error: "Please enter a word or short phrase (2 to 80 characters).",
        code: "INVALID_INPUT",
      });
      return;
    }

    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({
        error: "Gemini AI service is currently unavailable in this environment.",
        code: "AI_UNAVAILABLE",
      });
      return;
    }

    try {
      const prompt = `You are a calm, practical IELTS Writing vocabulary coach.
Explain the English word or phrase "${term}"${context ? ` in the essay context "${context}"` : ""}.

Return JSON with:
- meaning: clear, learner-friendly definition in 1-2 plain sentences.
- registerNote: brief guidance on whether it suits Academic Writing, General Training letters, or casual speech.
- naturalCollocations: 3 to 5 natural collocations using this term.
- exampleSentence: one natural IELTS-style example sentence using the term accurately.
- commonPitfall: one specific grammar, preposition, countability, or register mistake learners often make with this term.`;

      const response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: prompt,
        config: {
          systemInstruction:
            "You are an IELTS lexical coach. Keep advice accurate, natural, encouraging, and concise. Never invent artificial thesaurus synonyms.",
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              meaning: { type: Type.STRING },
              registerNote: { type: Type.STRING },
              naturalCollocations: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              exampleSentence: { type: Type.STRING },
              commonPitfall: { type: Type.STRING },
            },
            required: [
              "meaning",
              "registerNote",
              "naturalCollocations",
              "exampleSentence",
              "commonPitfall",
            ],
          },
        },
      });

      const rawText = (response.text ?? "").trim();
      if (!rawText) {
        res.status(502).json({
          error: "Gemini returned an empty response. Please try again.",
          code: "EMPTY_RESPONSE",
        });
        return;
      }

      const parsed = JSON.parse(rawText);
      res.json({
        mode: "ai",
        term,
        explanation: parsed,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unknown upstream error";
      const status =
        message.includes("403") ||
        message.includes("PERMISSION_DENIED") ||
        message.includes("API_KEY")
          ? 503
          : message.includes("429") || message.includes("RESOURCE_EXHAUSTED")
            ? 429
            : 502;
      res.status(status).json({
        error:
          status === 429
            ? "The AI service is temporarily busy. Please retry shortly."
            : status === 503
              ? "Gemini AI is unavailable right now."
              : "Could not explain this term right now. Please retry.",
        code: status === 503 ? "AI_UNAVAILABLE" : "UPSTREAM_ERROR",
      });
    }
  });

  app.post("/api/evaluate-essay", async (req, res) => {
    const body = (req.body ?? {}) as {
      taskType?: unknown;
      promptText?: unknown;
      essayText?: unknown;
    };

    const taskType: ExaminerTaskType =
      body.taskType === "task1_academic" ||
      body.taskType === "task1_gt" ||
      body.taskType === "task2"
        ? body.taskType
        : "task2";
    const promptText =
      typeof body.promptText === "string" ? body.promptText.trim() : "";
    const essayText =
      typeof body.essayText === "string" ? body.essayText.trim() : "";

    const precheck = runEssayPrechecks(essayText, promptText, taskType);
    if (!precheck.valid) {
      res.status(400).json({
        error: precheck.blockingReason || "Invalid essay input.",
        code: "INVALID_INPUT",
      });
      return;
    }

    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({
        error: "Gemini AI service is currently unavailable in this environment.",
        code: "AI_UNAVAILABLE",
      });
      return;
    }

    const runSingleEvaluation = async (failedQuotesToFix?: string[]) => {
      const prompt = buildEvaluationPrompt({
        taskType,
        promptText,
        essayText,
        wordCount: precheck.wordCount,
        failedQuotesToFix,
      });

      const response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: prompt,
        config: {
          systemInstruction: EXAMINER_SYSTEM_INSTRUCTION,
          seed: 42,
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              taskType: {
                type: Type.STRING,
                enum: ["task1_academic", "task1_gt", "task2"],
              },
              overallEstimate: { type: Type.NUMBER },
              overallConfidenceLow: { type: Type.NUMBER },
              overallConfidenceHigh: { type: Type.NUMBER },
              overallSummary: { type: Type.STRING },
              wordCountAssessment: { type: Type.STRING },
              offTopicFlag: { type: Type.BOOLEAN },
              topPriorities: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              weakestParagraph: {
                type: Type.OBJECT,
                properties: {
                  paragraphNumber: { type: Type.INTEGER },
                  excerpt: { type: Type.STRING },
                  reason: { type: Type.STRING },
                },
                required: ["paragraphNumber", "excerpt", "reason"],
              },
              criteria: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    key: {
                      type: Type.STRING,
                      enum: ["task", "coherence", "lexical", "grammar"],
                    },
                    title: { type: Type.STRING },
                    estimatedBand: { type: Type.NUMBER },
                    confidenceLow: { type: Type.NUMBER },
                    confidenceHigh: { type: Type.NUMBER },
                    explanation: { type: Type.STRING },
                    strengths: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                    weaknesses: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                    evidenceQuotes: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                    improvementActions: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                  },
                  required: [
                    "key",
                    "title",
                    "estimatedBand",
                    "confidenceLow",
                    "confidenceHigh",
                    "explanation",
                    "strengths",
                    "weaknesses",
                    "evidenceQuotes",
                    "improvementActions",
                  ],
                },
              },
              flaggedSentences: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    original: { type: Type.STRING },
                    criterion: {
                      type: Type.STRING,
                      enum: ["task", "coherence", "lexical", "grammar"],
                    },
                    issue: { type: Type.STRING },
                    suggestedRevision: { type: Type.STRING },
                    whyItWorks: { type: Type.STRING },
                  },
                  required: [
                    "original",
                    "criterion",
                    "issue",
                    "suggestedRevision",
                    "whyItWorks",
                  ],
                },
              },
            },
            required: [
              "taskType",
              "overallEstimate",
              "overallConfidenceLow",
              "overallConfidenceHigh",
              "overallSummary",
              "wordCountAssessment",
              "offTopicFlag",
              "topPriorities",
              "weakestParagraph",
              "criteria",
              "flaggedSentences",
            ],
          },
        },
      });

      const finishReason = response.candidates?.[0]?.finishReason;
      if (finishReason === "SAFETY" || finishReason === "PROHIBITED_CONTENT") {
        const safetyErr = new Error("Response paused by safety filters.");
        safetyErr.name = "SAFETY_BLOCK";
        throw safetyErr;
      }

      const rawText = (response.text ?? "").trim();
      if (!rawText) {
        const emptyErr = new Error("Gemini returned an empty evaluation.");
        emptyErr.name = "EMPTY_RESPONSE";
        throw emptyErr;
      }

      const parsedJson = JSON.parse(rawText) as unknown;
      return EssayEvaluationSchema.parse(parsedJson);
    };

    try {
      let parsedEvaluation = await runSingleEvaluation();
      const unverifiedQuotes = findFabricatedQuotes(parsedEvaluation, essayText);

      // Verify evidence quotes verbatim; if any fail, retry once cleanly
      if (unverifiedQuotes.length > 0) {
        try {
          parsedEvaluation = await runSingleEvaluation(unverifiedQuotes);
        } catch {
          // Keep initial valid Zod result and hide unverified quotes below
        }
      }

      const { evaluation, hiddenQuoteCount } = sanitizeEvaluationQuotes(
        parsedEvaluation,
        essayText,
      );

      res.json({
        mode: "ai",
        disclaimer: EXAMINER_DISCLAIMER,
        hiddenQuoteCount,
        evaluation,
      });
    } catch (error) {
      const errName = error instanceof Error ? error.name : "";
      const message =
        error instanceof Error ? error.message : "Unknown evaluation error";

      if (errName === "SAFETY_BLOCK") {
        res.status(422).json({
          error:
            "This submission triggered automated content safety filters and could not be evaluated. Try revising sensitive wording and retrying.",
          code: "SAFETY_BLOCK",
        });
        return;
      }

      if (errName === "SyntaxError" || errName === "ZodError") {
        res.status(502).json({
          error:
            "The AI response format could not be verified cleanly. Please retry once.",
          code: "INVALID_RESPONSE_FORMAT",
        });
        return;
      }

      const status =
        message.includes("403") ||
        message.includes("PERMISSION_DENIED") ||
        message.includes("API_KEY")
          ? 503
          : message.includes("429") || message.includes("RESOURCE_EXHAUSTED")
            ? 429
            : 502;

      res.status(status).json({
        error:
          status === 429
            ? "The AI service is temporarily busy. Please wait a moment and retry."
            : status === 503
              ? "Gemini AI is unavailable right now."
              : "Could not complete the essay evaluation right now. Please retry.",
        code: status === 503 ? "AI_UNAVAILABLE" : "UPSTREAM_ERROR",
      });
    }
  });

  app.post("/api/rewrite-feedback", async (req, res) => {
    const body = (req.body ?? {}) as {
      taskType?: unknown;
      criterion?: unknown;
      originalSentence?: unknown;
      studentRewrite?: unknown;
    };

    const taskType: ExaminerTaskType =
      body.taskType === "task1_academic" ||
      body.taskType === "task1_gt" ||
      body.taskType === "task2"
        ? body.taskType
        : "task2";
    const criterion: ExaminerCriterionKey =
      body.criterion === "task" ||
      body.criterion === "coherence" ||
      body.criterion === "lexical" ||
      body.criterion === "grammar"
        ? body.criterion
        : "lexical";
    const originalSentence =
      typeof body.originalSentence === "string"
        ? body.originalSentence.trim()
        : "";
    const studentRewrite =
      typeof body.studentRewrite === "string" ? body.studentRewrite.trim() : "";

    if (originalSentence.length < 5 || studentRewrite.length < 5) {
      res.status(400).json({
        error: "Both original and rewritten sentences are required.",
        code: "INVALID_INPUT",
      });
      return;
    }

    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({
        error: "Gemini AI service is currently unavailable in this environment.",
        code: "AI_UNAVAILABLE",
      });
      return;
    }

    try {
      const prompt = buildRewriteFeedbackPrompt({
        taskType,
        criterion,
        originalSentence,
        studentRewrite,
      });

      const response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: prompt,
        config: {
          systemInstruction: REWRITE_FEEDBACK_SYSTEM_INSTRUCTION,
          seed: 42,
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              improvements: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              remainingIssues: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              benefitingCriteria: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              mentorSummary: { type: Type.STRING },
            },
            required: [
              "improvements",
              "remainingIssues",
              "benefitingCriteria",
              "mentorSummary",
            ],
          },
        },
      });

      const rawText = (response.text ?? "").trim();
      const parsed = RewriteFeedbackSchema.parse(JSON.parse(rawText));
      res.json({
        mode: "ai",
        ...parsed,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unknown upstream error";
      const status =
        message.includes("403") ||
        message.includes("PERMISSION_DENIED") ||
        message.includes("API_KEY")
          ? 503
          : message.includes("429") || message.includes("RESOURCE_EXHAUSTED")
            ? 429
            : 502;
      res.status(status).json({
        error:
          status === 429
            ? "The AI service is temporarily busy. Please retry shortly."
            : status === 503
              ? "Gemini AI is unavailable right now."
              : "Could not review your rewrite right now. Please retry.",
        code: status === 503 ? "AI_UNAVAILABLE" : "UPSTREAM_ERROR",
      });
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== "true",
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("/{*splat}", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`IELTS Writing Studio listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
