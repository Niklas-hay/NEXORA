"use strict";

const { createTeamPasswordHash } = require("../server");

if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== "function") {
  console.error("Starte dieses Tool in einem interaktiven Terminal, damit das Passwort nicht angezeigt wird.");
  process.exitCode = 1;
} else {
  const input = process.stdin;
  let password = "";
  let finished = false;
  input.setRawMode(true);
  input.setEncoding("utf8");
  input.resume();
  process.stdout.write("TEAM-Passwort eingeben (mindestens 12 Zeichen): ");

  input.on("data", async (chunk) => {
    if (finished) return;
    for (const character of chunk) {
      if (character === "\u0003") {
        finished = true;
        input.setRawMode(false);
        input.pause();
        process.stdout.write("\nAbgebrochen.\n");
        process.exitCode = 130;
        return;
      }
      if (character === "\r" || character === "\n") {
        finished = true;
        input.setRawMode(false);
        input.pause();
        try {
          const hash = await createTeamPasswordHash(password);
          password = "";
          process.stdout.write(`\nTEAM_PASSWORD_HASH=${hash}\n`);
        } catch (error) {
          password = "";
          console.error(`Hash konnte nicht erstellt werden: ${error.message}`);
          process.exitCode = 1;
        }
        return;
      }
      if (character === "\u007f" || character === "\b") {
        password = password.slice(0, -1);
      } else if (character >= " ") {
        password += character;
      }
    }
  });
}
