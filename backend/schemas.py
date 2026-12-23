from datetime import datetime
from typing import Optional
from pydantic import BaseModel, ConfigDict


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

    model_config = ConfigDict(from_attributes=True)