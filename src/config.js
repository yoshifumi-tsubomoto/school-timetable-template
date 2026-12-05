// src/config.js
// ↓ 自校のSupabaseプロジェクトの値に書き換えてください（Supabase管理画面 → Project Settings → API で確認できます）
export const SUPABASE_URL = "https://〇〇.supabase.co"; // 自校のProject URL
export const SUPABASE_KEY = "eyJ...";                    // 自校のanon（public）キー
export const SCHOOL_NAME  = "〇〇中学校";                 // 自校の学校名（アプリ初期表示に使われます）
export const ALLOWED_DOMAINS = ["〇〇.ed.jp"];        // 【v8_7_89】Google でログインしてよいアカウントのドメイン（@ のうしろ。複数あればカンマで区切る。[] にすると制限しない）
