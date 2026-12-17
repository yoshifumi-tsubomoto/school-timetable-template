// src/config.js
// ↓ 自校のSupabaseプロジェクトの値に書き換えてください（Supabase管理画面 → Project Settings → API で確認できます）
export const SUPABASE_URL = "https://〇〇.supabase.co"; // 自校のProject URL
export const SUPABASE_KEY = "eyJ...";                    // 自校のanon（public）キー
export const SCHOOL_NAME  = "〇〇中学校";                 // 自校の学校名（アプリ初期表示に使われます）
// ↓ 【v8_7_98〜】ログインを許すメールのドメイン（自校の Google アカウントのドメイン）。複数あればカンマで区切る。
//    書かない（この行を消す）と、ドメインでは制限しない（管理者かどうかは Supabase の admins の表で決まる）。
export const ALLOWED_DOMAINS = ["〇〇.ed.jp"];
