from pathlib import Path
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from sqlalchemy import text

from database import engine, Base
import models
from routers import blogs, auth, comments, moderation, community, chatbot, notifications, newsletters, messages

# Create SQLite tables automatically
Base.metadata.create_all(bind=engine)


def ensure_columns(table_name: str, migrations: list) -> None:
    """Safely add new columns to existing SQLite tables without losing data."""
    with engine.connect() as conn:
        result = conn.execute(text(f"PRAGMA table_info({table_name})"))
        existing_cols = {row[1] for row in result.fetchall()}
        for col_name, col_def in migrations:
            if col_name not in existing_cols:
                conn.execute(text(f"ALTER TABLE {table_name} ADD COLUMN {col_name} {col_def}"))
        conn.commit()


ensure_columns("blogs", [
    ("slug", "VARCHAR(255) DEFAULT ''"),
    ("scheduled_at", "DATETIME NULL"),
    ("cover_image", "TEXT DEFAULT ''"),
    ("images", "TEXT DEFAULT '[]'"),
    ("is_spam", "BOOLEAN NOT NULL DEFAULT 0"),
    ("spam_score", "INTEGER NOT NULL DEFAULT 0"),
    ("spam_reason", "VARCHAR(255) DEFAULT ''"),
    ("moderation_status", "VARCHAR(20) NOT NULL DEFAULT 'approved'"),
    ("report_count", "INTEGER NOT NULL DEFAULT 0"),
])

ensure_columns("users", [
    ("display_name", "VARCHAR(120) DEFAULT ''"),
    ("bio", "VARCHAR(400) DEFAULT ''"),
    ("location", "VARCHAR(100) DEFAULT ''"),
    ("website", "VARCHAR(255) DEFAULT ''"),
])

app = FastAPI(title="Papertrail Backend API")

UPLOAD_DIR = Path(__file__).resolve().parent / "uploads"
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
app.mount("/uploads", StaticFiles(directory=str(UPLOAD_DIR)), name="uploads")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Register routers
app.include_router(auth.router)
app.include_router(blogs.router)
app.include_router(comments.router)
app.include_router(moderation.router)
app.include_router(community.router)
app.include_router(chatbot.router)
app.include_router(notifications.router)
app.include_router(newsletters.router)
app.include_router(messages.router)


@app.get("/")
def home():
    return {"message": "Welcome to Papertrail Backend!"}


@app.get("/about")
def about():
    return {
        "project": "Papertrail",
        "tagline": "Editorial Writing Studio & Social Reading Platform",
        "description": "Full-stack blogging & social reading app with Gmail OTP auth, AI blog creator, swipe-up Reels-style stream, mutual DMs, spam moderation, drag-and-drop media, scheduling, notifications, and newsletters.",
        "backend": "FastAPI + SQLAlchemy (SQLite)",
        "frontend": "Vanilla HTML5, CSS3 & JavaScript",
        "license": "MIT",
        "github": "https://github.com/rishiprannav1/papertrail",
    }
