---
name: email
description: Read-only inbox triage that summarizes unread emails, extracts deadlines, and flags action items without modifying messages.
---

# Email Check Rules (READ-ONLY)

## 1. Strict Permission Boundary
- **Read-only mode only:** Only call list/read/search functions on the email MCP tool.
- **Never mutate the inbox:** Do NOT send, reply, forward, archive, delete, mark as read, or apply labels unless the user explicitly asks in a separate follow-up turn.

## 2. Triage & Output Format
Group unread messages by urgency (skip obvious spam/promo noise, and note how many low-priority messages were filtered out):

### Urgent / Deadlines
- **[Sender]** — *Subject* (Date)
  - **Summary:** 1 concise sentence.
  - **Action / Deadline:** Specific task and due date (or `None`).

### Informational / Updates
- **[Sender]** — *Subject* — 1-line takeaway.

### Filtered Noise
- `X` promotional/automated newsletters skipped.

## 3. Privacy & Accuracy
- Quote dates, dollar amounts, and meeting times verbatim from the message body.
- Never invent deadlines or infer actions that aren't explicitly stated.

## 4. Verification Checklist
- [ ] Zero write/modify email tool calls were made.
- [ ] Sender, subject, summary, and exact deadlines are clearly listed.
- [ ] Low-priority noise is summarized concisely without clutter.
