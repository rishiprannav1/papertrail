# Papertrail — Full-Stack Editorial Writing Studio

Papertrail is a full-stack blogging platform built with a clean white editorial UI and a secure **FastAPI + SQLite** backend. Users verify their Gmail with a 6-digit OTP before creating an account, then write, organise, filter, and manage their own private or published stories.

## Features

- **3-Step Gmail OTP Signup:** Verify Gmail via a 6-digit OTP (10-minute expiry) before choosing a username and password.
- **Secure Authentication:** Passwords hashed with `bcrypt` and sessions managed via signed **JWT** tokens (`PyJWT`).
- **Per-User Data Isolation:** Every story is linked to its author via a SQLite Foreign Key (`owner_id`), so users only see and manage their own blogs.
- **Full Blog CRUD:** Create, read, edit, publish/draft, and delete stories with real-time search, topic filtering, and sorting.
- **Editorial Writing Experience:**
  - Daily Writing Spark prompt card with one-click prefill into the editor.
  - Live word counter and automatic reading-time estimates.
  - Magazine-style Reader modal and distraction-free Writing Room.
  - Bottom-left Account card with a Workspace Settings modal (default topic, default status, and reader text size).

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | HTML5, CSS3, Vanilla JavaScript (Fetch API) |
| **Backend** | Python 3.9+, FastAPI, Uvicorn |
| **Database** | SQLite, SQLAlchemy ORM, Pydantic |
| **Auth & Email** | `bcrypt`, `PyJWT`, Gmail SMTP (`STARTTLS` Port 587), `python-dotenv` |

## Project Structure

```text
papertrail_blog_ui/
├── index.html             # Editorial UI, Writing Room, Reader, Auth & Settings modals
├── style.css              # White editorial theme and responsive layout
├── main.js                # Fetch API client, JWT handling, OTP flow & UI logic
├── .gitignore             # Excludes venv/, papertrail.db, and .env
└── backend/
    ├── main.py            # FastAPI app entry point & CORS setup
    ├── database.py        # SQLite engine & session lifecycle
    ├── models.py          # SQLAlchemy tables (EmailVerification, User, Blog)
    ├── schemas.py         # Pydantic request/response schemas
    ├── auth.py            # Password hashing, JWT creation & route guard
    ├── email_utils.py     # Cryptographic 6-digit OTP generator & Gmail SMTP sender
    ├── requirements.txt   # Python dependencies
    └── routers/
        ├── auth.py        # /auth/send-otp, /verify-otp, /register, /login, /me
        └── blogs.py       # Protected CRUD endpoints for /blogs
```

## Getting Started Locally

### 1. Clone the repository
```bash
git clone https://github.com/rishiprannav1/papertrail.git
cd papertrail
```

### 2. Set up the Python virtual environment
```bash
cd backend
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
```

### 3. Configure Gmail SMTP credentials
Generate a 16-character **Google App Password** from your Google Account (requires 2-Step Verification enabled), then create `backend/.env`:

```env
GMAIL_USER=yourgmail@gmail.com
GMAIL_APP_PASSWORD=xxxx xxxx xxxx xxxx
```

> Never commit `backend/.env` or `backend/papertrail.db` to GitHub. Both are excluded via `.gitignore`.

### 4. Start the FastAPI backend
```bash
uvicorn main:app --reload
```
The API runs at `http://127.0.0.1:8000` and interactive Swagger docs are available at `http://127.0.0.1:8000/docs`.

### 5. Open the frontend
Open `index.html` in your browser (on macOS: `open index.html` from the root folder).

## API Overview

| Method | Endpoint | Description | Auth Required |
| :--- | :--- | :--- | :--- |
| `POST` | `/auth/send-otp` | Send a 6-digit verification OTP to Gmail | No |
| `POST` | `/auth/verify-otp` | Verify the 6-digit OTP | No |
| `POST` | `/auth/register` | Create account (only after Gmail verification) | No |
| `POST` | `/auth/login` | Authenticate and receive a JWT access token | No |
| `GET` | `/auth/me` | Fetch current logged-in user details | Yes |
| `GET` | `/blogs/` | List logged-in user's stories (supports filters/search) | Yes |
| `POST` | `/blogs/` | Create a new story | Yes |
| `PUT` | `/blogs/{id}` | Update an existing story | Yes |
| `PATCH` | `/blogs/{id}/publish` | Publish a draft story | Yes |
| `DELETE` | `/blogs/{id}` | Delete a story | Yes |
