# Security Policy

## Reporting a Vulnerability
If you discover a security vulnerability in **Papertrail**, please **do not** open a public issue with exploit details. Instead, open a private security advisory on GitHub or contact the maintainer directly.

## Security Practices Built Into Papertrail
- **Passwords:** Hashed with `bcrypt` and salted per user; `hashed_password` is never returned in API responses.
- **Sessions:** Signed `HS256` JWT bearer tokens via `PyJWT`.
- **Signup Gate:** Server-side Gmail OTP verification (`secrets.randbelow`) with 10-minute expiry and one-time clearing.
- **Data Isolation:** Strict ownership checks on editing, deleting, scheduling, and moderating blogs & comments.
- **Mutual DM Enforcement:** Direct messaging strictly requires mutual follows on the server (`403 Forbidden` otherwise).
- **Upload Safety:** Allowed image extensions only (`.jpg`, `.jpeg`, `.png`, `.webp`, `.gif`, `.svg`), 5 MB per-file cap, UUID filenames.
- **Secrets Management:** `backend/.env`, `backend/papertrail.db`, `backend/venv/`, and `backend/uploads/` are excluded by `.gitignore`.

> **Production note:** Before deploying publicly, move `SECRET_KEY` in `backend/auth.py` into `backend/.env` and restrict CORS `allow_origins` to your deployed frontend domain.
