import { z } from "zod";

// The JSON the model must return. Shared source of truth for the web and iOS clients:
// they should decode exactly these fields.
export const CoinAnalysis = z.object({
  identified: z.boolean(),
  country: z.string().nullable(),
  denomination: z.string().nullable(),
  series: z.string().nullable(),
  year: z.number().int().nullable(),
  mint_mark: z.string().nullable(),
  confidence: z.number(),
  composition: z.object({
    metal: z.string().nullable(),
    fineness: z.number().nullable(),
    weight_g: z.number().nullable(),
    notes: z.string().nullable(),
  }),
  estimated_grade: z.string().nullable(),
  grade_notes: z.string(),
  varieties_to_check: z.array(
    z.object({
      name: z.string(),
      what_to_look_for: z.string(),
      visible_in_photo: z.enum(["yes", "no", "unclear"]),
    }),
  ),
  errors_spotted: z.array(z.string()),
  value_range_usd: z.object({
    low: z.number().nullable(),
    high: z.number().nullable(),
  }),
  value_notes: z.string(),
  photo_quality_issues: z.array(z.string()),
  retake_advice: z.string().nullable(),
});

export type CoinAnalysis = z.infer<typeof CoinAnalysis>;

const Photo = z.object({
  media_type: z.enum(["image/jpeg", "image/png", "image/webp"]),
  data: z.string().min(1), // base64, no data: prefix
});

export const AnalyzeRequest = z.object({
  front: Photo,
  back: Photo,
});

export type AnalyzeRequest = z.infer<typeof AnalyzeRequest>;
