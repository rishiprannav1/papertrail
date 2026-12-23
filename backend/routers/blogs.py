from datetime import datetime
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, status as http_status
from sqlalchemy.orm import Session
from sqlalchemy import or_

from database import get_db
from models import Blog
from schemas import BlogCreate, BlogUpdate, BlogResponse

router = APIRouter(prefix="/blogs", tags=["Blogs"])


# 1. Create a blog (draft or published)
@router.post("/", response_model=BlogResponse, status_code=http_status.HTTP_201_CREATED)
def create_blog(blog: BlogCreate, db: Session = Depends(get_db)):
    new_blog = Blog(
        title=blog.title,
        content=blog.content,
        excerpt=blog.excerpt or "",
        category=blog.category or "General",
        status=blog.status or "draft"
    )
    db.add(new_blog)
    db.commit()
    db.refresh(new_blog)
    return new_blog


# 2. Get all blogs (supports ?status=, ?category=, ?search=)
@router.get("/", response_model=List[BlogResponse])
def get_blogs(
    status: Optional[str] = None,
    category: Optional[str] = None,
    search: Optional[str] = None,
    db: Session = Depends(get_db)
):
    query = db.query(Blog)

    if status:
        query = query.filter(Blog.status == status)
    if category:
        query = query.filter(Blog.category == category)
    if search:
        search_pattern = f"%{search}%"
        query = query.filter(
            or_(
                Blog.title.ilike(search_pattern),
                Blog.content.ilike(search_pattern),
                Blog.excerpt.ilike(search_pattern)
            )
        )

    return query.order_by(Blog.created_at.desc()).all()


# 3. Get a single blog by ID
@router.get("/{blog_id}", response_model=BlogResponse)
def get_blog(blog_id: int, db: Session = Depends(get_db)):
    blog = db.query(Blog).filter(Blog.id == blog_id).first()
    if not blog:
        raise HTTPException(status_code=404, detail="Blog not found")
    return blog


# 4. Update a blog
@router.put("/{blog_id}", response_model=BlogResponse)
def update_blog(blog_id: int, updated_data: BlogUpdate, db: Session = Depends(get_db)):
    blog = db.query(Blog).filter(Blog.id == blog_id).first()
    if not blog:
        raise HTTPException(status_code=404, detail="Blog not found")

    update_fields = updated_data.model_dump(exclude_unset=True)
    for key, value in update_fields.items():
        setattr(blog, key, value)

    blog.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(blog)
    return blog


# 5. Publish a draft
@router.patch("/{blog_id}/publish", response_model=BlogResponse)
def publish_blog(blog_id: int, db: Session = Depends(get_db)):
    blog = db.query(Blog).filter(Blog.id == blog_id).first()
    if not blog:
        raise HTTPException(status_code=404, detail="Blog not found")

    blog.status = "published"
    blog.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(blog)
    return blog


# 6. Delete a blog
@router.delete("/{blog_id}")
def delete_blog(blog_id: int, db: Session = Depends(get_db)):
    blog = db.query(Blog).filter(Blog.id == blog_id).first()
    if not blog:
        raise HTTPException(status_code=404, detail="Blog not found")

    db.delete(blog)
    db.commit()
    return {"message": f"Blog {blog_id} deleted successfully"}