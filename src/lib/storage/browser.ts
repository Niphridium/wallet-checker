"use client";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
let client: SupabaseClient | undefined;
export function browserStorage(url: string, key: string) { return client ??= createClient(url, key); }
