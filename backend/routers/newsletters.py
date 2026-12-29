from datetime import datetime
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Response, status as http_status
from sqlalchemy.orm import Session

from auth import get_current_user
from database import get_db
from email_utils import send_email
from models import Follow, Newsletter, NewsletterDelivery, NewsletterSubscriber, User
from routers.notifications import create_notification
from schemas import (
    NewsletterAnalyticsSummary,
    NewsletterCreate,
    NewsletterDeliveryResponse,
    NewsletterDetailAnalyticsResponse,
    NewsletterResponse,
    NewsletterScheduleRequest,
    NewsletterUpdate,
    SubscriberCreate,
    SubscriberResponse,
)

router = APIRouter(prefix="/newsletters", tags=["Newsletters & Analytics"])

# 1x1 transparent GIF for email open tracking pixel
TRACKING_PIXEL = (
    b"GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff!"
    b"\xf9\x04\x01\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01"
    b"\x00\x00\x02\x02D\x01\x00;"
)


def _compute_analytics(deliveries: List[NewsletterDelivery]) -> NewsletterAnalyticsSummary:
    total = len(deliveries)
    delivered = sum(1 for d in deliveries if d.status == "sent")
    failed = sum(1 for d in deliveries if d.status == "failed")
    opens = sum(1 for d in deliveries if d.opened)
    clicks = sum(1 for d in deliveries if d.clicked)
    open_rate = round((opens / delivered) * 100, 1) if delivered > 0 else 0.0
    click_rate = round((clicks / delivered) * 100, 1) if delivered > 0 else 0.0
    return NewsletterAnalyticsSummary(
        total_recipients=total,
        delivered=delivered,
        failed=failed,
        opens=opens,
        clicks=clicks,
        open_rate=open_rate,
        click_rate=click_rate,
    )


def _serialize_newsletter(db: Session, newsletter: Newsletter) -> NewsletterResponse:
    deliveries = (
        db.query(NewsletterDelivery)
        .filter(NewsletterDelivery.newsletter_id == newsletter.id)
        .all()
    )
    return NewsletterResponse(
        id=newsletter.id,
        owner_id=newsletter.owner_id,
        subject=newsletter.subject,
        preheader=newsletter.preheader or "",
        content=newsletter.content,
        audience=newsletter.audience or "subscribers",
        custom_recipients=newsletter.custom_recipients or "",
        status=newsletter.status or "draft",
        scheduled_for=newsletter.scheduled_for,
        sent_at=newsletter.sent_at,
        created_at=newsletter.created_at,
        updated_at=newsletter.updated_at,
        analytics=_compute_analytics(deliveries),
    )


def _resolve_recipients(db: Session, newsletter: Newsletter, owner: User) -> List[str]:
    emails = []
    if newsletter.audience == "followers":
        follower_ids = [
            r[0] for r in db.query(Follow.follower_id).filter(Follow.following_id == owner.id).all()
        ]
        if follower_ids:
            emails = [u.email for u in db.query(User).filter(User.id.in_(follower_ids)).all() if u.email]
    elif newsletter.audience == "custom":
        raw = newsletter.custom_recipients or ""
        emails = [e.strip().lower() for e in raw.replace(";", ",").replace("\n", ",").split(",") if "@" in e]
    else:
        subs = (
            db.query(NewsletterSubscriber)
            .filter(NewsletterSubscriber.owner_id == owner.id, NewsletterSubscriber.status == "active")
            .all()
        )
        emails = [s.email for s in subs if "@" in (s.email or "")]

    # Deduplicate while preserving order
    seen = set()
    unique = []
    for e in emails:
        key = e.strip().lower()
        if key and key not in seen:
            seen.add(key)
            unique.append(key)

    # Fallback: if no subscribers yet, record the owner's own email so test sends work
    if not unique and owner.email:
        unique = [owner.email.lower()]
    return unique


def _deliver_newsletter(db: Session, newsletter: Newsletter, owner: User) -> NewsletterResponse:
    recipients = _resolve_recipients(db, newsletter, owner)
    now = datetime.utcnow()

    # Clear any prior queued records if re-sending
    db.query(NewsletterDelivery).filter(NewsletterDelivery.newsletter_id == newsletter.id).delete()

    delivered_count = 0
    failed_count = 0

    for email in recipients:
        preheader_html = (
            f'<p style="color:#5f5d56;font-style:italic;">{newsletter.preheader}</p>'
            if newsletter.preheader
            else ""
        )
        html_body = (
            f"<div style='font-family:Georgia,serif;max-width:600px;margin:0 auto;color:#161614;'>"
            f"<p style='font-size:12px;color:#1b4d3e;letter-spacing:0.1em;font-weight:bold;'>PAPERTRAIL NEWSLETTER</p>"
            f"<h1 style='margin:6px 0 8px;'>{newsletter.subject}</h1>"
            f"{preheader_html}"
            f"<hr style='border:none;border-top:1px solid #e8e5de;margin:18px 0;'/>"
            f"<div style='font-family:sans-serif;line-height:1.7;white-space:pre-wrap;'>{newsletter.content}</div>"
            f"</div>"
        )
        ok, err = send_email(
            email,
            newsletter.subject,
            f"{newsletter.preheader}\n\n{newsletter.content}\n\n— Sent via Papertrail",
            html_body=html_body,
        )
        status_val = "sent" if ok else "failed"
        if ok:
            delivered_count += 1
        else:
            failed_count += 1

        db.add(
            NewsletterDelivery(
                newsletter_id=newsletter.id,
                recipient_email=email,
                status=status_val,
                error_message="" if ok else err,
                sent_at=now,
            )
        )

    newsletter.status = "sent"
    newsletter.sent_at = now
    newsletter.updated_at = now
    db.commit()
    db.refresh(newsletter)

    create_notification(
        db,
        user_id=owner.id,
        notif_type="newsletter",
        title=f"Newsletter sent: {newsletter.subject}",
        message=f"Dispatched to {len(recipients)} recipient(s) — {delivered_count} delivered, {failed_count} failed.",
    )
    return _serialize_newsletter(db, newsletter)


def _to_naive_utc(dt: datetime) -> datetime:
    if dt.tzinfo is not None:
        return dt.replace(tzinfo=None)
    return dt


# 1. List newsletters with analytics summary
@router.get("/", response_model=List[NewsletterResponse])
def list_newsletters(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    items = (
        db.query(Newsletter)
        .filter(Newsletter.owner_id == current_user.id)
        .order_by(Newsletter.updated_at.desc())
        .all()
    )
    return [_serialize_newsletter(db, n) for n in items]


# 2. Create newsletter (draft, scheduled, or send immediately)
@router.post("/", response_model=NewsletterResponse, status_code=http_status.HTTP_201_CREATED)
def create_newsletter(
    payload: NewsletterCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    subject = (payload.subject or "").strip()
    content = (payload.content or "").strip()
    if not subject or not content:
        raise HTTPException(status_code=400, detail="Subject and content are required.")

    scheduled_for = _to_naive_utc(payload.scheduled_for) if payload.scheduled_for else None
    initial_status = "scheduled" if (scheduled_for and not payload.send_now) else "draft"

    newsletter = Newsletter(
        owner_id=current_user.id,
        subject=subject,
        preheader=(payload.preheader or "").strip(),
        content=content,
        audience=(payload.audience or "subscribers").strip(),
        custom_recipients=(payload.custom_recipients or "").strip(),
        status=initial_status,
        scheduled_for=scheduled_for,
    )
    db.add(newsletter)
    db.commit()
    db.refresh(newsletter)

    if payload.send_now:
        return _deliver_newsletter(db, newsletter, current_user)

    return _serialize_newsletter(db, newsletter)


# 3. Update newsletter
@router.put("/{newsletter_id}", response_model=NewsletterResponse)
def update_newsletter(
    newsletter_id: int,
    payload: NewsletterUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    newsletter = (
        db.query(Newsletter)
        .filter(Newsletter.id == newsletter_id, Newsletter.owner_id == current_user.id)
        .first()
    )
    if not newsletter:
        raise HTTPException(status_code=404, detail="Newsletter not found")

    fields = payload.model_dump(exclude_unset=True)
    if "scheduled_for" in fields and fields["scheduled_for"] is not None:
        fields["scheduled_for"] = _to_naive_utc(fields["scheduled_for"])
        if newsletter.status == "draft":
            newsletter.status = "scheduled"
    for k, v in fields.items():
        setattr(newsletter, k, v)
    newsletter.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(newsletter)
    return _serialize_newsletter(db, newsletter)


# 4. Schedule newsletter
@router.post("/{newsletter_id}/schedule", response_model=NewsletterResponse)
def schedule_newsletter(
    newsletter_id: int,
    payload: NewsletterScheduleRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    newsletter = (
        db.query(Newsletter)
        .filter(Newsletter.id == newsletter_id, Newsletter.owner_id == current_user.id)
        .first()
    )
    if not newsletter:
        raise HTTPException(status_code=404, detail="Newsletter not found")

    newsletter.scheduled_for = _to_naive_utc(payload.scheduled_for)
    newsletter.status = "scheduled"
    newsletter.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(newsletter)
    return _serialize_newsletter(db, newsletter)


# 5. Send newsletter immediately
@router.post("/{newsletter_id}/send", response_model=NewsletterResponse)
def send_newsletter_now(
    newsletter_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    newsletter = (
        db.query(Newsletter)
        .filter(Newsletter.id == newsletter_id, Newsletter.owner_id == current_user.id)
        .first()
    )
    if not newsletter:
        raise HTTPException(status_code=404, detail="Newsletter not found")
    return _deliver_newsletter(db, newsletter, current_user)


# 6. Dispatch any due scheduled newsletters
@router.post("/dispatch-due")
def dispatch_due_newsletters(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    now = datetime.utcnow()
    due = (
        db.query(Newsletter)
        .filter(
            Newsletter.owner_id == current_user.id,
            Newsletter.status == "scheduled",
            Newsletter.scheduled_for.isnot(None),
            Newsletter.scheduled_for <= now,
        )
        .all()
    )
    dispatched = []
    for nl in due:
        res = _deliver_newsletter(db, nl, current_user)
        dispatched.append(res.id)
    return {"dispatched_count": len(dispatched), "newsletter_ids": dispatched}


# 7. Detailed delivery analytics
@router.get("/{newsletter_id}/analytics", response_model=NewsletterDetailAnalyticsResponse)
def get_newsletter_analytics(
    newsletter_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    newsletter = (
        db.query(Newsletter)
        .filter(Newsletter.id == newsletter_id, Newsletter.owner_id == current_user.id)
        .first()
    )
    if not newsletter:
        raise HTTPException(status_code=404, detail="Newsletter not found")

    deliveries = (
        db.query(NewsletterDelivery)
        .filter(NewsletterDelivery.newsletter_id == newsletter.id)
        .order_by(NewsletterDelivery.id.desc())
        .all()
    )
    return NewsletterDetailAnalyticsResponse(
        newsletter=_serialize_newsletter(db, newsletter),
        deliveries=[NewsletterDeliveryResponse.model_validate(d) for d in deliveries],
    )


# 8. Open & Click tracking endpoints
@router.get("/{newsletter_id}/track/open")
def track_open(
    newsletter_id: int,
    email: Optional[str] = None,
    db: Session = Depends(get_db),
):
    q = db.query(NewsletterDelivery).filter(NewsletterDelivery.newsletter_id == newsletter_id)
    if email:
        q = q.filter(NewsletterDelivery.recipient_email == email.strip().lower())
    delivery = q.first()
    if delivery:
        delivery.opened = True
        delivery.open_count = (delivery.open_count or 0) + 1
        delivery.opened_at = delivery.opened_at or datetime.utcnow()
        db.commit()
    return Response(content=TRACKING_PIXEL, media_type="image/gif")


@router.post("/{newsletter_id}/track/click")
def track_click(
    newsletter_id: int,
    email: Optional[str] = None,
    db: Session = Depends(get_db),
):
    q = db.query(NewsletterDelivery).filter(NewsletterDelivery.newsletter_id == newsletter_id)
    if email:
        q = q.filter(NewsletterDelivery.recipient_email == email.strip().lower())
    delivery = q.first()
    if delivery:
        delivery.opened = True
        delivery.clicked = True
        delivery.open_count = max(delivery.open_count or 0, 1)
        delivery.click_count = (delivery.click_count or 0) + 1
        delivery.clicked_at = delivery.clicked_at or datetime.utcnow()
        db.commit()
    return {"tracked": bool(delivery)}


# 9. Delete newsletter
@router.delete("/{newsletter_id}")
def delete_newsletter(
    newsletter_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    newsletter = (
        db.query(Newsletter)
        .filter(Newsletter.id == newsletter_id, Newsletter.owner_id == current_user.id)
        .first()
    )
    if not newsletter:
        raise HTTPException(status_code=404, detail="Newsletter not found")
    db.delete(newsletter)
    db.commit()
    return {"message": "Newsletter deleted."}


# 10. Subscriber management
@router.get("/subscribers/list", response_model=List[SubscriberResponse])
def list_subscribers(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return (
        db.query(NewsletterSubscriber)
        .filter(NewsletterSubscriber.owner_id == current_user.id)
        .order_by(NewsletterSubscriber.created_at.desc())
        .all()
    )


@router.post("/subscribers", response_model=SubscriberResponse, status_code=http_status.HTTP_201_CREATED)
def add_subscriber(
    payload: SubscriberCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    email = (payload.email or "").strip().lower()
    if "@" not in email:
        raise HTTPException(status_code=400, detail="Please enter a valid email address.")

    existing = (
        db.query(NewsletterSubscriber)
        .filter(NewsletterSubscriber.owner_id == current_user.id, NewsletterSubscriber.email == email)
        .first()
    )
    if existing:
        existing.status = "active"
        if payload.name:
            existing.name = payload.name.strip()
        db.commit()
        db.refresh(existing)
        return existing

    sub = NewsletterSubscriber(
        owner_id=current_user.id,
        email=email,
        name=(payload.name or "").strip(),
        status="active",
    )
    db.add(sub)
    db.commit()
    db.refresh(sub)
    return sub


@router.delete("/subscribers/{sub_id}")
def delete_subscriber(
    sub_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    sub = (
        db.query(NewsletterSubscriber)
        .filter(NewsletterSubscriber.id == sub_id, NewsletterSubscriber.owner_id == current_user.id)
        .first()
    )
    if not sub:
        raise HTTPException(status_code=404, detail="Subscriber not found")
    db.delete(sub)
    db.commit()
    return {"message": "Subscriber removed."}


# 11. Reader self-subscribe / unsubscribe toggle for a writer's newsletter
@router.post("/subscribe/{author_id}")
def toggle_newsletter_subscription(
    author_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if author_id == current_user.id:
        raise HTTPException(status_code=400, detail="You cannot subscribe to your own newsletter.")

    author = db.query(User).filter(User.id == author_id).first()
    if not author:
        raise HTTPException(status_code=404, detail="Author not found")

    email = (current_user.email or "").strip().lower()
    if not email or "@" not in email:
        raise HTTPException(status_code=400, detail="Your account does not have a valid email address.")

    existing = (
        db.query(NewsletterSubscriber)
        .filter(NewsletterSubscriber.owner_id == author_id, NewsletterSubscriber.email == email)
        .first()
    )

    if existing and existing.status == "active":
        existing.status = "unsubscribed"
        subscribed = False
    elif existing:
        existing.status = "active"
        existing.name = (current_user.display_name or current_user.username or "").strip()
        subscribed = True
    else:
        db.add(
            NewsletterSubscriber(
                owner_id=author_id,
                email=email,
                name=(current_user.display_name or current_user.username or "").strip(),
                status="active",
            )
        )
        subscribed = True

    db.commit()

    if subscribed:
        create_notification(
            db,
            user_id=author_id,
            notif_type="newsletter",
            title=f"@{current_user.username} subscribed to your newsletter",
            message=f"{email} joined your active subscriber list.",
        )

    subscriber_count = (
        db.query(NewsletterSubscriber)
        .filter(NewsletterSubscriber.owner_id == author_id, NewsletterSubscriber.status == "active")
        .count()
    )
    return {"subscribed": subscribed, "subscriber_count": subscriber_count}
