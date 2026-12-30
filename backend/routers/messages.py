from typing import List
from fastapi import APIRouter, Depends, HTTPException, status as http_status
from sqlalchemy import and_, or_
from sqlalchemy.orm import Session

from auth import get_current_user
from database import get_db
from models import DirectMessage, Follow, User
from routers.community import _build_public_profile
from routers.notifications import create_notification
from schemas import (
    ConversationSummaryResponse,
    DirectMessageCreate,
    DirectMessageResponse,
)

router = APIRouter(prefix="/messages", tags=["Direct Messages"])


def is_mutual_follow(db: Session, user_a_id: int, user_b_id: int) -> bool:
    if user_a_id == user_b_id:
        return False
    a_follows_b = (
        db.query(Follow)
        .filter(Follow.follower_id == user_a_id, Follow.following_id == user_b_id)
        .first()
        is not None
    )
    b_follows_a = (
        db.query(Follow)
        .filter(Follow.follower_id == user_b_id, Follow.following_id == user_a_id)
        .first()
        is not None
    )
    return a_follows_b and b_follows_a


def _mutual_user_ids(db: Session, current_user_id: int) -> List[int]:
    following = {
        r[0] for r in db.query(Follow.following_id).filter(Follow.follower_id == current_user_id).all()
    }
    followers = {
        r[0] for r in db.query(Follow.follower_id).filter(Follow.following_id == current_user_id).all()
    }
    return sorted(following & followers)


# 1. List conversations (only mutual followers can be messaged)
@router.get("/conversations", response_model=List[ConversationSummaryResponse])
def list_conversations(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    mutual_ids = _mutual_user_ids(db, current_user.id)
    if not mutual_ids:
        return []

    users = db.query(User).filter(User.id.in_(mutual_ids)).all()
    summaries: List[ConversationSummaryResponse] = []

    for other in users:
        last_msg = (
            db.query(DirectMessage)
            .filter(
                or_(
                    and_(DirectMessage.sender_id == current_user.id, DirectMessage.receiver_id == other.id),
                    and_(DirectMessage.sender_id == other.id, DirectMessage.receiver_id == current_user.id),
                )
            )
            .order_by(DirectMessage.created_at.desc())
            .first()
        )
        unread_count = (
            db.query(DirectMessage)
            .filter(
                DirectMessage.sender_id == other.id,
                DirectMessage.receiver_id == current_user.id,
                DirectMessage.is_read.is_(False),
            )
            .count()
        )
        summaries.append(
            ConversationSummaryResponse(
                user=_build_public_profile(db, other, current_user),
                last_message=last_msg.content if last_msg else "",
                last_message_at=last_msg.created_at if last_msg else None,
                unread_count=unread_count,
            )
        )

    summaries.sort(
        key=lambda s: (s.last_message_at is not None, s.last_message_at or s.user.created_at),
        reverse=True,
    )
    return summaries


# 2. Get total unread DM count
@router.get("/unread-count")
def get_unread_dm_count(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    count = (
        db.query(DirectMessage)
        .filter(
            DirectMessage.receiver_id == current_user.id,
            DirectMessage.is_read.is_(False),
        )
        .count()
    )
    return {"unread_count": count}


# 3. Get message thread with a mutual follower (marks incoming messages read)
@router.get("/{other_user_id}", response_model=List[DirectMessageResponse])
def get_thread(
    other_user_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if not is_mutual_follow(db, current_user.id, other_user_id):
        raise HTTPException(
            status_code=403,
            detail="You can only message users when you both follow each other.",
        )

    other = db.query(User).filter(User.id == other_user_id).first()
    if not other:
        raise HTTPException(status_code=404, detail="User not found")

    # Mark incoming messages as read
    db.query(DirectMessage).filter(
        DirectMessage.sender_id == other_user_id,
        DirectMessage.receiver_id == current_user.id,
        DirectMessage.is_read.is_(False),
    ).update({"is_read": True})
    db.commit()

    msgs = (
        db.query(DirectMessage)
        .filter(
            or_(
                and_(DirectMessage.sender_id == current_user.id, DirectMessage.receiver_id == other_user_id),
                and_(DirectMessage.sender_id == other_user_id, DirectMessage.receiver_id == current_user.id),
            )
        )
        .order_by(DirectMessage.created_at.asc())
        .all()
    )
    names = {current_user.id: current_user.username, other.id: other.username}
    return [
        DirectMessageResponse(
            id=m.id,
            sender_id=m.sender_id,
            receiver_id=m.receiver_id,
            sender_username=names.get(m.sender_id, ""),
            content=m.content,
            is_read=bool(m.is_read),
            created_at=m.created_at,
        )
        for m in msgs
    ]


# 4. Send a direct message (strictly mutual followers only)
@router.post("/{other_user_id}", response_model=DirectMessageResponse, status_code=http_status.HTTP_201_CREATED)
def send_direct_message(
    other_user_id: int,
    payload: DirectMessageCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    content = (payload.content or "").strip()
    if not content:
        raise HTTPException(status_code=400, detail="Message cannot be empty.")
    if len(content) > 2000:
        raise HTTPException(status_code=400, detail="Message is too long (max 2000 characters).")

    if not is_mutual_follow(db, current_user.id, other_user_id):
        raise HTTPException(
            status_code=403,
            detail="Direct messaging is only available when both users follow each other.",
        )

    other = db.query(User).filter(User.id == other_user_id).first()
    if not other:
        raise HTTPException(status_code=404, detail="User not found")

    msg = DirectMessage(
        sender_id=current_user.id,
        receiver_id=other_user_id,
        content=content,
        is_read=False,
    )
    db.add(msg)
    db.commit()
    db.refresh(msg)

    create_notification(
        db,
        user_id=other_user_id,
        notif_type="system",
        title=f"New message from @{current_user.username}",
        message=content[:180],
    )

    return DirectMessageResponse(
        id=msg.id,
        sender_id=msg.sender_id,
        receiver_id=msg.receiver_id,
        sender_username=current_user.username,
        content=msg.content,
        is_read=bool(msg.is_read),
        created_at=msg.created_at,
    )
