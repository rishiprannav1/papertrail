from datetime import datetime
from typing import Optional
from pydantic import BaseModel, ConfigDict


# --- Auth Schemas ---
class UserCreate(BaseModel):
    username: str
    email: str
    password: str


class UserResponse(BaseModel):
    id: int
    username: str
    email: str
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class Token(BaseModel):
    access_token: str
    token_type: str


# --- Blog Schemas ---
class BlogCreate(BaseModel):
    title: str
    content: str
    excerpt: Optional[str] = ""
    category: Optional[str] = "General"
    status: Optional[str] = "draft"


class BlogUpdate(BaseModel):
    title: Optional[str] = None
    content: Optional[str] = None
    excerpt: Optional[str] = None
    category: Optional[str] = None
    status: Optional[str] = None


class BlogResponse(BaseModel):
    id: int
    title: str
    content: str
    excerpt: Optional[str] = ""
    category: Optional[str] = "General"
    status: Optional[str] = "draft"
    created_at: datetime
    updated_at: datetime
    owner_id: int

    model_config = ConfigDict(from_attributes=True)