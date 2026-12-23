# Repository Guidelines

## Project Structure

Hako Mail is a single-user webmail app that receives mail through Gmail IMAP and sends through SMTP.

- `src/` contains the React client. Start with `main.tsx` for the UI, `api.ts` for server requests, and `style.css` for styling. The HTML entry point is `index.html` at the repository root.
- `server/index.ts` runs Express. Mail synchronization lives in `imap.ts`, outgoing mail in `send.ts`, credential storage in `store.ts`, and SQLite caching in `cache.ts`.
- `shared.ts` holds types and helpers used by both client and server. Tests live in `tests/`.

## Build, Test, and Development Commands

Use Node.js 24 to match CI. Run commands from the repository root.

- `npm ci` installs dependencies from `package-lock.json`.
- `npm run build` runs strict TypeScript checks and builds the client into `dist/` with Vite.
- `npm start` builds the app and starts Express at `http://127.0.0.1:3000` by default.
- `npm test` runs all `tests/*.test.ts` files. Run `node --test tests/quotes.test.ts` to focus on one file.

## Coding Style and Naming

Follow the existing Prettier style with two-space indentation, double quotes, semicolons, and trailing commas. Use PascalCase for components and types (`Compose.tsx`, `Draft`) and camelCase for functions and helper modules (`formatListDate`, `listDate.ts`). Use type-only imports where appropriate. Include explicit `.ts` extensions in relative imports that Node executes directly.

## Temporary Workarounds

When adding a temporary workaround or emergency fix, document it in the same change, near the affected code or in a relevant repository document such as `README.md`. Include why it is needed, the specific condition that makes it safe to remove, and how to undo it and verify the result. For a dependency override, identify the upstream constraint and how to check that a fixed version resolves without the override.

Recheck the removal condition when updating the affected code or dependency. Once it is met, remove the workaround, verify the result, and update or remove the corresponding note.

## Testing Guidelines

Use `node:test` and `node:assert/strict`. Name files `<feature>.test.ts` and describe expected behavior in Japanese, following the existing tests. For mail tests, follow `tests/mail.test.ts` to isolate storage in a temporary directory and mock IMAP and SMTP. Never send real email from tests. CI runs builds and tests on Ubuntu and Windows for code changes. No coverage threshold is configured.

## Commits and Pull Requests

Use short, imperative English commit subjects, such as `Validate outgoing IDs`. Target `main`, explain the change and its motivation, link relevant issues, and report build and test results. For UI changes, include screenshots with personal information redacted.

## Local Data and Security

Keep `data/`, `cache/`, credentials, and keys out of Git. Never delete `data/` when clearing the cache. It holds the credential vault and pending outgoing mail. Follow `SECURITY.md` to report vulnerabilities privately.
