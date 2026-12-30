from datetime import datetime
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, status as http_status
from sqlalchemy.orm import Session

from auth import get_current_user
from database import get_db
from email_utils import send_email
from models import ArticleAlert, Blog, Notification, NotificationPreference, User
from schemas import (
    ArticleAlertCreate,
    ArticleAlertResponse,
    NotificationListResponse,
    NotificationPreferenceResponse,
    NotificationPreferenceUpdate,
    NotificationResponse,
)

router = APIRouter(prefix="/notifications", tags=["Notifications & Alerts"])


def get_or_create_preferences(db: Session, user_id: int) -> NotificationPreference:
    prefs = (
        db.query(NotificationPreference)
        .filter(NotificationPreference.user_id == user_id)
        .first()
    )
    if not prefs:
        prefs = NotificationPreference(user_id=user_id)
        db.add(prefs)
        db.commit()
        db.refresh(prefs)
    return prefs


def create_notification(
    db: Session,
    *,
    user_id: int,
    notif_type: str,
    title: str,
    message: str,
    blog_id: Optional[int] = None,
    force_email: bool = False,
    force_push: bool = False,
) -> Optional[Notification]:
    prefs = get_or_create_preferences(db, user_id)
    type_enabled_map = {
        "news_alert": prefs.news_alerts_enabled,
        "comment": prefs.comment_alerts_enabled,
        "like": prefs.like_alerts_enabled,
        "follow": prefs.follow_alerts_enabled,
        "newsletter": prefs.newsletter_enabled,
        "system": True,
    }
    if not type_enabled_map.get(notif_type, True) and not force_push and not force_email:
        return None

    # In-app + Papertrail pop-out notifications for all activity.
    # Only send Gmail for explicit email-worthy events (never likes, comments, follows, or DMs by default).
    email_types = {"newsletter", "news_alert"}
    use_email = bool(force_email or (prefs.email_enabled and notif_type in email_types))
    use_push = bool(prefs.push_enabled or force_push)

    notif = Notification(
        user_id=user_id,
        type=notif_type,
        title=title[:200],
        message=message,
        blog_id=blog_id,
        is_read=False,
        channel_email=False,
        channel_push=use_push,
    )
    db.add(notif)
    db.commit()
    db.refresh(notif)

    if use_email:
        user = db.query(User).filter(User.id == user_id).first()
        if user and user.email:
            ok, _ = send_email(
                user.email,
                f"Papertrail: {title}",
                f"{title}\n\n{message}\n\n— Papertrail Notifications",
            )
            if ok:
                notif.channel_email = True
                db.commit()
                db.refresh(notif)

    return notif


def dispatch_article_alerts(db: Session, blog: Blog) -> int:
    """Match newly published/created blogs against active ArticleAlert rules."""
    if blog.is_spam or blog.moderation_status in ("spam", "hidden"):
        return 0

    alerts = db.query(ArticleAlert).filter(ArticleAlert.is_active.is_(True)).all()
    if not alerts:
        return 0

    haystack = f"{blog.title} {blog.excerpt or ''} {blog.content}".lower()
    blog_cat = (blog.category or "").lower()
    triggered_users = set()
    created = 0

    for alert in alerts:
        # Don't spam alert author on their own story
        if alert.user_id == blog.owner_id:
            continue
        if alert.user_id in triggered_users:
            continue

        cat_ok = (alert.category or "All").lower() in ("all", "") or alert.category.lower() == blog_cat
        kw = (alert.keyword or "").strip().lower()
        kw_ok = (not kw) or (kw in haystack)

        if cat_ok and kw_ok:
            label = f"“{alert.keyword}”" if alert.keyword else alert.category
            create_notification(
                db,
                user_id=alert.user_id,
                notif_type="news_alert",
                title=f"New article alert: {blog.title}",
                message=f"Matched your alert for {label} in {blog.category}.",
                blog_id=blog.id,
                force_email=False,
                force_push=bool(alert.push_notify),
            )
            triggered_users.add(alert.user_id)
            created += 1

    return created


# 1. List notifications + unread count
@router.get("/", response_model=NotificationListResponse)
def list_notifications(
    unread_only: bool = False,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    query = db.query(Notification).filter(Notification.user_id == current_user.id)
    if unread_only:
        query = query.filter(Notification.is_read.is_(False))
    items = query.order_by(Notification.created_at.desc()).limit(100).all()
    unread_count = (
        db.query(Notification)
        .filter(Notification.user_id == current_user.id, Notification.is_read.is_(False))
        .count()
    )
    return NotificationListResponse(notifications=items, unread_count=unread_count)


# 2. Mark one notification as read
@router.patch("/{notif_id}/read", response_model=NotificationResponse)
def mark_notification_read(
    notif_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    notif = (
        db.query(Notification)
        .filter(Notification.id == notif_id, Notification.user_id == current_user.id)
        .first()
    )
    if not notif:
        raise HTTPException(status_code=404, detail="Notification not found")
    notif.is_read = True
    db.commit()
    db.refresh(notif)
    return notif


# 3. Mark all notifications as read
@router.patch("/read-all")
def mark_all_notifications_read(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    db.query(Notification).filter(
        Notification.user_id == current_user.id,
        Notification.is_read.is_(False),
    ).update({"is_read": True})
    db.commit()
    return {"message": "All notifications marked as read."}


# 4. Delete a notification
@router.delete("/{notif_id}")
def delete_notification(
    notif_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    notif = (
        db.query(Notification)
        .filter(Notification.id == notif_id, Notification.user_id == current_user.id)
        .first()
    )
    if not notif:
        raise HTTPException(status_code=404, detail="Notification not found")
    db.delete(notif)
    db.commit()
    return {"message": "Notification deleted."}


# 5. Notification preferences (email / push / news alerts / social)
@router.get("/preferences", response_model=NotificationPreferenceResponse)
def get_preferences(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return get_or_create_preferences(db, current_user.id)


@router.put("/preferences", response_model=NotificationPreferenceResponse)
def update_preferences(
    payload: NotificationPreferenceUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    prefs = get_or_create_preferences(db, current_user.id)
    for key, val in payload.model_dump(exclude_unset=True).items():
        setattr(prefs, key, bool(val))
    prefs.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(prefs)
    return prefs


# 6. Test email + push notification
@router.post("/test-push", response_model=NotificationResponse)
def send_test_notification(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    notif = create_notification(
        db,
        user_id=current_user.id,
        notif_type="system",
        title="Papertrail test alert",
        message="Your in-app, browser push, and email notification pipeline is working!",
        force_push=True,
    )
    return notif


# 7. News Article Alerts CRUD
@router.get("/alerts", response_model=List[ArticleAlertResponse])
def list_article_alerts(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return (
        db.query(ArticleAlert)
        .filter(ArticleAlert.user_id == current_user.id)
        .order_by(ArticleAlert.created_at.desc())
        .all()
    )


@router.post("/alerts", response_model=ArticleAlertResponse, status_code=http_status.HTTP_201_CREATED)
def create_article_alert(
    payload: ArticleAlertCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    keyword = (payload.keyword or "").strip()
    category = (payload.category or "All").strip() or "All"
    if not keyword and category.lower() == "all":
        raise HTTPException(status_code=400, detail="Enter a keyword or select a specific category.")

    alert = ArticleAlert(
        user_id=current_user.id,
        keyword=keyword,
        category=category,
        email_notify=payload.email_notify,
        push_notify=payload.push_notify,
        is_active=True,
    )
    db.add(alert)
    db.commit()
    db.refresh(alert)
    return alert


@router.patch("/alerts/{alert_id}/toggle", response_model=ArticleAlertResponse)
def toggle_article_alert(
    alert_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    alert = (
        db.query(ArticleAlert)
        .filter(ArticleAlert.id == alert_id, ArticleAlert.user_id == current_user.id)
        .first()
    )
    if not alert:
        raise HTTPException(status_code=404, detail="Alert not found")
    alert.is_active = not alert.is_active
    db.commit()
    db.refresh(alert)
    return alert


@router.delete("/alerts/{alert_id}")
def delete_article_alert(
    alert_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    alert = (
        db.query(ArticleAlert)
        .filter(ArticleAlert.id == alert_id, ArticleAlert.user_id == current_user.id)
        .first()
    )
    if not alert:
        raise HTTPException(status_code=404, detail="Alert not found")
    db.delete(alert)
    db.commit()
    return {"message": "Alert deleted."}
