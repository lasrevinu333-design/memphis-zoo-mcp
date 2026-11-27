#!/usr/bin/env node
/**
 * Migrate Annie's Log data from local JSON files to Supabase.
 * Run once during deployment.
 *
 * Usage:
 *   node migrate-annie-log.js
 *
 * Requires env vars:
 *   SUPABASE_URL
 *   SUPABASE_SERVICE_ROLE_KEY
 *   ANNIE_DATA_DIR (optional, defaults to /home/eric/.hermes/profiles/annie/data)
 */

import "dotenv/config";
import { createClient } from "@supabase/supabase-js";
import { readFileSync, existsSync } from "node:fs";
import crypto from "node:crypto";

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const DATA_DIR = process.env.ANNIE_DATA_DIR || "/home/eric/.hermes/profiles/annie/data";

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required");
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function readJson(filename) {
  const path = `${DATA_DIR}/${filename}`;
  if (!existsSync(path)) {
    console.log(`  ${filename}: not found, skipping`);
    return null;
  }
  try {
    return JSON.parse(readFileSync(path, "utf-8"));
  } catch (err) {
    throw new Error(`Cannot parse retained import source ${filename}.`, { cause: err });
  }
}

function originalId(kind, index, row) {
  return row.id || crypto.createHash("sha256")
    .update(JSON.stringify(["annie-log-import-v1", kind, index, row]))
    .digest("hex").slice(0, 24);
}

async function main() {
  console.log("=== Annie's Log Migration ===\n");
  const logData = readJson("annies_log.json");
  const contactsData = readJson("annie_contacts.json");
  const chatState = readJson("annie_chat_state.json");
  let failedWrites = 0;

  // 1. Apply SQL migration
  console.log("Step 1: Applying SQL migration...");
  const sqlPath = new URL("../supabase/migrations/005_annie_log.sql", import.meta.url).pathname;
  if (existsSync(sqlPath)) {
    console.log(`  SQL file: ${sqlPath}`);
    console.log("  NOTE: Run this SQL manually in Supabase SQL Editor or via the Supabase CLI.");
    console.log("  The tables use RLS with service-role bypass, so no additional grants needed.");
  }

  // 2. Migrate notes
  console.log("\nStep 2: Migrating notes...");
  if (logData?.notes?.length) {
    for (const [index, note] of logData.notes.entries()) {
      const id = originalId("note", index, note);
      const { error } = await supabase.from("annie_log_notes").upsert({
        id,
        content: note.content || "",
        created_at: note.created_at || new Date().toISOString(),
        updated_at: note.updated_at || note.created_at || new Date().toISOString(),
      });
      if (error) {
        failedWrites += 1;
        console.error(`  ERROR note ${id}: ${error.message}`);
      } else {
        console.log(`  Note ${id}: OK`);
      }
    }
  } else {
    console.log("  No notes to migrate.");
  }

  // 3. Migrate reminders
  console.log("\nStep 3: Migrating reminders...");
  if (logData?.reminders?.length) {
    for (const [index, r] of logData.reminders.entries()) {
      const id = originalId("reminder", index, r);
      const { error } = await supabase.from("annie_log_reminders").upsert({
        id,
        content: r.content || "",
        due: r.due || "",
        fingerprint: r.fingerprint || "",
        done: r.status === "done",
        done_at: r.completed_at || null,
        created_at: r.created_at || new Date().toISOString(),
        updated_at: r.updated_at || r.created_at || new Date().toISOString(),
      });
      if (error) {
        failedWrites += 1;
        console.error(`  ERROR reminder ${id}: ${error.message}`);
      } else {
        console.log(`  Reminder ${id}: OK (done=${r.status === "done"})`);
      }
    }
  } else {
    console.log("  No reminders to migrate.");
  }

  // 4. Migrate suggested reminders
  console.log("\nStep 4: Migrating suggested reminders...");
  if (logData?.suggested_reminders?.length) {
    for (const [index, s] of logData.suggested_reminders.entries()) {
      const id = originalId("suggested-reminder", index, s);
      const { error } = await supabase.from("annie_log_suggested_reminders").upsert({
        id,
        content: s.content || "",
        due: s.due || "",
        fingerprint: s.fingerprint || "",
        status: s.status || "pending",
        created_at: s.created_at || new Date().toISOString(),
        updated_at: s.updated_at || s.created_at || new Date().toISOString(),
      });
      if (error) {
        failedWrites += 1;
        console.error(`  ERROR suggested ${id}: ${error.message}`);
      } else {
        console.log(`  Suggested reminder ${id}: OK`);
      }
    }
  } else {
    console.log("  No suggested reminders to migrate.");
  }

  // 5. Migrate contacts
  console.log("\nStep 5: Migrating contacts...");
  if (contactsData?.contacts?.length) {
    for (const [index, c] of contactsData.contacts.entries()) {
      const id = originalId("contact", index, c);
      const { error } = await supabase.from("annie_contacts").upsert({
        id,
        name: c.full_name || "",
        phone: c.phone || "",
        email: c.email || "",
        notes: c.notes || "",
        source: c.source === "manual" ? "manual" : "manual",
        created_at: c.created_at || new Date().toISOString(),
        updated_at: c.updated_at || c.created_at || new Date().toISOString(),
      });
      if (error) {
        failedWrites += 1;
        console.error(`  ERROR contact ${id}: ${error.message}`);
      } else {
        console.log(`  Contact ${id} (${c.full_name}): OK`);
      }
    }
  } else {
    console.log("  No contacts to migrate.");
  }

  // 6. Migrate suggested contacts
  console.log("\nStep 6: Migrating suggested contacts...");
  if (contactsData?.suggested_contacts?.length) {
    for (const [index, s] of contactsData.suggested_contacts.entries()) {
      const id = originalId("suggested-contact", index, s);
      const { error } = await supabase.from("annie_suggested_contacts").upsert({
        id,
        name: s.full_name || "",
        phone: s.phone || "",
        email: s.email || "",
        notes: s.notes || "",
        status: s.status || "pending",
        created_at: s.created_at || new Date().toISOString(),
        updated_at: s.updated_at || s.created_at || new Date().toISOString(),
      });
      if (error) {
        failedWrites += 1;
        console.error(`  ERROR suggested contact ${id}: ${error.message}`);
      } else {
        console.log(`  Suggested contact ${id}: OK`);
      }
    }
  } else {
    console.log("  No suggested contacts to migrate.");
  }

  // 7. Migrate chat state
  console.log("\nStep 7: Migrating chat state...");
  if (chatState) {
    const history = Array.isArray(chatState.history) ? chatState.history : [];
    const savedChats = Array.isArray(chatState.savedChats) ? chatState.savedChats : [];
    const { error } = await supabase.from("annie_chat_state").upsert({
      id: "default",
      history,
      saved_chats: savedChats,
      updated_at: chatState.updatedAt || new Date().toISOString(),
    });
    if (error) {
        failedWrites += 1;
      console.error(`  ERROR chat state: ${error.message}`);
    } else {
      console.log(`  Chat state: OK (${history.length} msgs, ${savedChats.length} saved)`);
    }
  } else {
    console.log("  No chat state to migrate.");
  }

  if (failedWrites > 0) {
    throw new Error(`Historical import was partial. ${failedWrites} writes did not receive successful confirmation.`);
  }
  console.log("\n=== Migration complete ===");
}

main().catch(err => {
  console.error("Migration failed:", err);
  process.exit(1);
});
