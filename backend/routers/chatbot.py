import json
import os
import re
import urllib.request
from typing import Dict, List, Optional
from dotenv import load_dotenv
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from auth import get_current_user
from database import get_db
from models import Blog, User
from routers.community import enrich_blogs
from schemas import BlogResponse
from spam_filter import check_blog_spam, format_spam_reason

load_dotenv(override=True)

router = APIRouter(prefix="/chat", tags=["AI Chatbot"])

BLOG_INTENT_RE = re.compile(
    r"\b(create|write|draft|generate|make|compose|publish|add|post|build)\b.*\b(blog|story|article|post|essay)\b"
    r"|\b(blog|story|article|post)\b\s+(about|on|for|regarding)\b",
    re.IGNORECASE,
)

TOPIC_CATEGORIES = {
    "Technology": ["ai", "tech", "code", "coding", "python", "software", "app", "web", "robot", "computer", "mobile", "phone", "laptop", "data", "cloud", "internet", "cyber", "javascript", "api"],
    "Travel": ["travel", "trip", "journey", "city", "beach", "mountain", "flight", "tour", "vacation", "country", "explore", "india", "paris", "japan"],
    "Lifestyle": ["habit", "morning", "coffee", "routine", "sleep", "health", "fitness", "mindful", "peace", "mental", "wellness", "minimal", "home", "food", "cook"],
    "Entertainment": ["movie", "film", "music", "song", "album", "series", "show", "book", "game", "gaming", "cinema", "concert"],
    "Ideas": ["idea", "future", "startup", "design", "creativ", "learn", "education", "study", "productivity", "career", "work", "money", "business"],
    "Personal": ["life", "memory", "friend", "family", "diary", "journal", "myself", "story of", "reflection", "gratitude", "lesson"],
}


class ChatMessage(BaseModel):
    role: str
    content: str


class ChatRequest(BaseModel):
    message: str
    history: Optional[List[ChatMessage]] = []


class ChatResponse(BaseModel):
    reply: str
    action: str = "chat"  # "chat" | "blog_created"
    blog: Optional[BlogResponse] = None
    provider: str = "builtin"  # "gemini" | "builtin"


def _detect_category(text: str) -> str:
    lower = text.lower()
    for category, keywords in TOPIC_CATEGORIES.items():
        if any(kw in lower for kw in keywords):
            return category
    return "Personal"


def _extract_topic(message: str) -> str:
    cleaned = message.strip()
    patterns = [
        r"(?:create|write|draft|generate|make|compose|publish|add|post|build)\s+(?:me\s+)?(?:a\s+|an\s+|the\s+)?(?:[\w-]+\s+){0,2}?(?:blog|story|article|post|essay)\s+(?:about|on|for|regarding|titled|called)?\s*",
        r"^(?:[\w-]+\s+)?(?:blog|story|article|post)\s+(?:about|on|for|regarding)\s*",
    ]
    for pat in patterns:
        new_val = re.sub(pat, "", cleaned, count=1, flags=re.IGNORECASE).strip()
        if new_val and new_val.lower() != cleaned.lower():
            cleaned = new_val
            break
    cleaned = re.sub(r"\b(and publish it|as published|as a draft|in drafts|please)\b", "", cleaned, flags=re.IGNORECASE)
    cleaned = cleaned.strip(" .,!?;:\"'")
    return cleaned or "Mindful Everyday Writing"


def _generate_with_gemini(prompt: str, *, want_json_blog: bool) -> Optional[str]:
    api_key = (os.getenv("GEMINI_API_KEY") or "").strip()
    if not api_key:
        return None

    url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key={api_key}"
    if want_json_blog:
        instruction = (
            "You are Papertrail AI, an editorial writing assistant. "
            "Based on the user request, return ONLY valid JSON (no markdown fences) with keys: "
            '"title" (string, max 85 chars), "category" (one of Personal, Technology, Lifestyle, Ideas, Travel, Entertainment, Other), '
            '"excerpt" (string, 1 crisp sentence max 160 chars), "content" (string, thoughtful 4-5 paragraph editorial blog post).'
        )
    else:
        instruction = (
            "You are Papertrail AI, a concise, helpful editorial assistant inside Papertrail blogging studio. "
            "Keep responses friendly, clear, and practical (under 140 words)."
        )

    payload = {
        "contents": [{"parts": [{"text": f"{instruction}\n\nUser request: {prompt}"}]}],
        "generationConfig": {"temperature": 0.7},
    }
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        return data["candidates"][0]["content"]["parts"][0]["text"].strip()
    except Exception:
        return None


def _build_builtin_blog(message: str) -> Dict[str, str]:
    topic = _extract_topic(message)
    title_topic = topic[0].upper() + topic[1:] if topic else "Thoughtful Ideas"
    title = title_topic if len(title_topic) <= 80 else f"{title_topic[:77].rsplit(' ', 1)[0]}…"
    category = _detect_category(message)
    excerpt = f"A thoughtful perspective on {topic.lower()} — exploring why it matters today and what we can learn from it."

    content = (
        f"Every so often, a topic like {topic.lower()} invites us to slow down and look a little closer. "
        f"Beneath the everyday noise, there are small patterns and lessons that shape how we think, work, and live.\n\n"
        f"Why {title_topic} Matters Right Now\n"
        f"When we take time to examine {topic.lower()}, we begin to notice the shift from surface-level curiosity to deeper understanding. "
        f"The choices people make around it often reflect broader changes in creativity, habit, and intention.\n\n"
        f"Key Takeaways to Reflect On\n"
        f"• Start small and stay consistent — meaningful progress with {topic.lower()} rarely happens overnight.\n"
        f"• Focus on clarity over complexity — simple, honest approaches tend to last the longest.\n"
        f"• Share your perspective — writing about {topic.lower()} helps turn vague thoughts into clear insights.\n\n"
        f"Looking Ahead\n"
        f"Whether you are just beginning to explore {topic.lower()} or have been thinking about it for years, "
        f"keep asking curious questions and refining your draft as your ideas evolve."
    )
    return {
        "title": title,
        "category": category,
        "excerpt": excerpt,
        "content": content,
    }


def _parse_json_object(raw: str) -> Optional[Dict]:
    cleaned = raw.strip()
    cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
    cleaned = re.sub(r"\s*```$", "", cleaned)
    try:
        parsed = json.loads(cleaned)
        return parsed if isinstance(parsed, dict) else None
    except Exception:
        return None


@router.post("/", response_model=ChatResponse)
def chat_with_assistant(
    payload: ChatRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    message = (payload.message or "").strip()
    if not message:
        raise HTTPException(status_code=400, detail="Message cannot be empty.")

    wants_blog = bool(BLOG_INTENT_RE.search(message))
    wants_publish = bool(re.search(r"\b(publish|published|live)\b", message, re.IGNORECASE))

    if wants_blog:
        provider = "builtin"
        draft = None

        raw_gemini = _generate_with_gemini(message, want_json_blog=True)
        if raw_gemini:
            parsed = _parse_json_object(raw_gemini)
            if parsed and parsed.get("title") and parsed.get("content"):
                draft = {
                    "title": str(parsed["title"]).strip()[:100],
                    "category": str(parsed.get("category") or _detect_category(message)).strip(),
                    "excerpt": str(parsed.get("excerpt") or "").strip()[:180],
                    "content": str(parsed["content"]).strip(),
                }
                provider = "gemini"

        if draft is None:
            draft = _build_builtin_blog(message)

        status_value = "published" if wants_publish else "draft"
        spam_result = check_blog_spam(
            db,
            title=draft["title"],
            content=draft["content"],
            owner_id=current_user.id,
        )

        new_blog = Blog(
            title=draft["title"],
            content=draft["content"],
            excerpt=draft["excerpt"],
            category=draft["category"],
            status=status_value,
            cover_image="",
            images="[]",
            is_spam=spam_result["is_spam"],
            spam_score=spam_result["spam_score"],
            spam_reason=format_spam_reason(spam_result["reasons"]),
            moderation_status=spam_result["status"],
            owner_id=current_user.id,
        )
        db.add(new_blog)
        db.commit()
        db.refresh(new_blog)

        enriched = enrich_blogs(db, [new_blog], current_user)[0]
        label = "published" if status_value == "published" else "saved as a draft"
        return ChatResponse(
            reply=f"I created “{enriched.title}” under {enriched.category} and {label}. You can read or edit it right below!",
            action="blog_created",
            blog=enriched,
            provider=provider,
        )

    # Normal conversational assistant reply
    gemini_reply = _generate_with_gemini(message, want_json_blog=False)
    if gemini_reply:
        return ChatResponse(reply=gemini_reply, action="chat", provider="gemini")

    lower = message.lower()
    if any(k in lower for k in ["idea", "prompt", "topic", "suggest"]):
        reply = (
            "Here are 3 story ideas you can ask me to write:\n"
            "• “Create a blog about morning habits that boost focus”\n"
            "• “Write a technology blog about the future of AI”\n"
            "• “Draft a travel story about a quiet weekend trip”"
        )
    elif any(k in lower for k in ["hi", "hello", "hey"]):
        reply = (
            f"Hi @{current_user.username}! I'm your Papertrail AI assistant. "
            "Ask me something like “Create a blog about mental peace” and I'll write and save it for you immediately."
        )
    else:
        reply = (
            "I can write and save blogs directly to your workspace! Try saying:\n"
            "“Create a blog about <your topic>” (add “and publish it” if you want it live right away)."
        )

    return ChatResponse(reply=reply, action="chat", provider="builtin")
