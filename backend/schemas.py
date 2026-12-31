from datetime import datetime
from typing import List, Optional, Dict
from pydantic import BaseModel, ConfigDict


# --- Auth Schemas ---
class SendOTPRequest(BaseModel):
    email: str


class VerifyOTPRequest(BaseModel):
    email: str
    otp: str


class UserCreate(BaseModel):
    username: str
    email: str
    password: str


class UserResponse(BaseModel):
    id: int
    username: str
    email: str
    is_verified: bool
    display_name: Optional[str] = ""
    bio: Optional[str] = ""
    location: Optional[str] = ""
    website: Optional[str] = ""
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class ProfileUpdate(BaseModel):
    display_name: Optional[str] = None
    bio: Optional[str] = None
    location: Optional[str] = None
    website: Optional[str] = None


class PublicProfileResponse(BaseModel):
    id: int
    username: str
    display_name: str = ""
    bio: str = ""
    location: str = ""
    website: str = ""
    created_at: datetime
    followers_count: int = 0
    following_count: int = 0
    subscribers_count: int = 0
    published_count: int = 0
    is_following: bool = False
    is_mutual: bool = False
    is_subscribed: bool = False
    is_self: bool = False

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
    scheduled_at: Optional[datetime] = None
    cover_image: Optional[str] = ""
    images: Optional[List[str]] = []


class BlogUpdate(BaseModel):
    title: Optional[str] = None
    content: Optional[str] = None
    excerpt: Optional[str] = None
    category: Optional[str] = None
    status: Optional[str] = None
    scheduled_at: Optional[datetime] = None
    cover_image: Optional[str] = None
    images: Optional[List[str]] = None


class BlogResponse(BaseModel):
    id: int
    title: str
    content: str
    excerpt: Optional[str] = ""
    category: Optional[str] = "General"
    status: Optional[str] = "draft"
    slug: str = ""
    scheduled_at: Optional[datetime] = None
    cover_image: Optional[str] = ""
    images: List[str] = []
    is_spam: bool = False
    spam_score: int = 0
    spam_reason: Optional[str] = ""
    moderation_status: str = "approved"
    report_count: int = 0
    comment_count: int = 0
    likes_count: int = 0
    is_liked: bool = False
    is_bookmarked: bool = False
    author_username: str = ""
    author_display_name: str = ""
    is_following_author: bool = False
    is_subscribed_to_author: bool = False
    created_at: datetime
    updated_at: datetime
    owner_id: int

    model_config = ConfigDict(from_attributes=True)


class ProfileDetailResponse(BaseModel):
    profile: PublicProfileResponse
    blogs: List[BlogResponse] = []


class BlogModerateRequest(BaseModel):
    moderation_status: str  # "approved" | "pending" | "spam" | "hidden"


class BlogReportRequest(BaseModel):
    reason: str = "Spam / unwanted content"
    details: Optional[str] = ""


# --- Comment Schemas ---
class CommentCreate(BaseModel):
    content: str
    parent_id: Optional[int] = None


class CommentUpdate(BaseModel):
    content: str


class CommentModerateRequest(BaseModel):
    status: str  # "approved" | "pending" | "spam" | "hidden"


class CommentResponse(BaseModel):
    id: int
    blog_id: int
    author_id: int
    author_username: str = "unknown"
    blog_title: Optional[str] = None
    parent_id: Optional[int] = None
    content: str
    status: str = "approved"
    spam_score: int = 0
    spam_reason: Optional[str] = ""
    is_reported: bool = False
    created_at: datetime
    updated_at: datetime
    replies: List["CommentResponse"] = []

    model_config = ConfigDict(from_attributes=True)


CommentResponse.model_rebuild()


class ModerationQueueResponse(BaseModel):
    blogs: List[BlogResponse]
    comments: List[CommentResponse]
    counts: Dict[str, int]


# --- Notifications & Article Alerts Schemas ---
class NotificationResponse(BaseModel):
    id: int
    user_id: int
    type: str
    title: str
    message: str
    blog_id: Optional[int] = None
    is_read: bool = False
    channel_email: bool = False
    channel_push: bool = False
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class NotificationListResponse(BaseModel):
    notifications: List[NotificationResponse]
    unread_count: int = 0


class NotificationPreferenceUpdate(BaseModel):
    email_enabled: Optional[bool] = None
    push_enabled: Optional[bool] = None
    news_alerts_enabled: Optional[bool] = None
    comment_alerts_enabled: Optional[bool] = None
    like_alerts_enabled: Optional[bool] = None
    follow_alerts_enabled: Optional[bool] = None
    newsletter_enabled: Optional[bool] = None


class NotificationPreferenceResponse(BaseModel):
    email_enabled: bool = True
    push_enabled: bool = True
    news_alerts_enabled: bool = True
    comment_alerts_enabled: bool = True
    like_alerts_enabled: bool = True
    follow_alerts_enabled: bool = True
    newsletter_enabled: bool = True

    model_config = ConfigDict(from_attributes=True)


class ArticleAlertCreate(BaseModel):
    keyword: Optional[str] = ""
    category: Optional[str] = "All"
    email_notify: bool = True
    push_notify: bool = True


class ArticleAlertResponse(BaseModel):
    id: int
    user_id: int
    keyword: str
    category: str
    email_notify: bool
    push_notify: bool
    is_active: bool
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


# --- Newsletter Schemas ---
class SubscriberCreate(BaseModel):
    email: str
    name: Optional[str] = ""


class SubscriberResponse(BaseModel):
    id: int
    email: str
    name: str = ""
    status: str = "active"
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class NewsletterCreate(BaseModel):
    subject: str
    preheader: Optional[str] = ""
    content: str
    audience: Optional[str] = "subscribers"  # subscribers | followers | custom
    custom_recipients: Optional[str] = ""
    scheduled_for: Optional[datetime] = None
    send_now: bool = False


class NewsletterUpdate(BaseModel):
    subject: Optional[str] = None
    preheader: Optional[str] = None
    content: Optional[str] = None
    audience: Optional[str] = None
    custom_recipients: Optional[str] = None
    scheduled_for: Optional[datetime] = None


class NewsletterScheduleRequest(BaseModel):
    scheduled_for: datetime


class NewsletterAnalyticsSummary(BaseModel):
    total_recipients: int = 0
    delivered: int = 0
    failed: int = 0
    opens: int = 0
    clicks: int = 0
    open_rate: float = 0.0
    click_rate: float = 0.0


class NewsletterDeliveryResponse(BaseModel):
    id: int
    recipient_email: str
    status: str
    error_message: str = ""
    opened: bool = False
    clicked: bool = False
    open_count: int = 0
    click_count: int = 0
    sent_at: Optional[datetime] = None
    opened_at: Optional[datetime] = None
    clicked_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)


class NewsletterResponse(BaseModel):
    id: int
    owner_id: int
    subject: str
    preheader: str = ""
    content: str
    audience: str = "subscribers"
    custom_recipients: str = ""
    status: str = "draft"
    scheduled_for: Optional[datetime] = None
    sent_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime
    analytics: NewsletterAnalyticsSummary = NewsletterAnalyticsSummary()

    model_config = ConfigDict(from_attributes=True)


class NewsletterDetailAnalyticsResponse(BaseModel):
    newsletter: NewsletterResponse
    deliveries: List[NewsletterDeliveryResponse] = []


# --- Direct Messaging Schemas (Mutual Followers Only) ---
class DirectMessageCreate(BaseModel):
    content: str


class DirectMessageResponse(BaseModel):
    id: int
    sender_id: int
    receiver_id: int
    sender_username: str = ""
    content: str
    is_read: bool = False
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class ConversationSummaryResponse(BaseModel):
    user: PublicProfileResponse
    last_message: str = ""
    last_message_at: Optional[datetime] = None
    unread_count: int = 0
