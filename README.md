# BriefReady

*The AI drafts, the code verifies, and you decide.*

**Team:** HACKWINNERS

## The Problem
Freelancers and small studios often receive vague, contradictory, or incomplete website requests buried in emails and chat threads. Jumping straight into building leads to missed requirements, scope creep, and costly revisions—while pasting raw client messages into AI tools risks leaking personal data or trusting hallucinated requirements.

## The Solution
BriefReady turns a client's message into a verified, actionable project brief:
- **Browser-side masking**: Phone numbers (`[PHONE_1]`), emails (`[EMAIL_1]`), and names listed in **Hide these names** (`[NAME_1]`) are masked in the browser before any request. Only the masked client message is sent to `api/extract.ts`—**My Notes** and separated freelancer chat lines are never sent.
- **Deterministic verification**: A requirement is marked **Confirmed** only when its quote is an exact substring of the client's message. Vague words (`modern`, `simple`, `ASAP`, `quickly`) and contradictions are flagged **Unclear**, and missing items from the 8-point checklist (`pages`, `features`, `content`, `deadline`, `budget`, `hosting`, `revisions`, `definition of done`) show `"To be confirmed"`.
- **Actionable workspace**: Splits work into **Safe to start**, **Waiting on an answer**, **Blocked**, and **Rejected**; drafts up to 7 ordered plain-language follow-up questions with reply re-verification; and stores immutable version snapshots with side-by-side diffs in `localStorage`.
- **Resilient fallback**: If the AI endpoint fails, times out, or returns invalid JSON, BriefReady falls back to local rules across the 8-item checklist.

## Setup Steps

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env.local` and set your server-side credentials:
   ```env
   LLM_API_KEY=your_api_key_here
   LLM_MODEL=gpt-4o-mini
   LLM_API_URL=https://api.openai.com/v1/chat/completions
   ```
3. Run unit tests and build:
   ```bash
   npm test
   npm run build
   ```
4. Start the local dev server:
   ```bash
   npm run dev
   ```
5. **Deploy to Vercel**: Import the repository at [vercel.com/new](https://vercel.com/new), add `LLM_API_KEY` and `LLM_MODEL` (and optionally `LLM_API_URL`) in **Project Settings → Environment Variables**, and deploy.
