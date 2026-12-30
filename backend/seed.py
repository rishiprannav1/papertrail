"""
Idempotent seed script for Papertrail.
Adds realistic demo users, blogs, slugs, follows (including mutuals),
likes, bookmarks, comments/replies, and newsletter subscribers.
Run with:  cd backend && source venv/bin/activate && python seed.py
"""
from datetime import datetime, timedelta
from database import Base, SessionLocal, engine
import main  # Ensures schema creation & column migrations
from auth import hash_password
from models import (
    Blog,
    BlogLike,
    Bookmark,
    Comment,
    DirectMessage,
    Follow,
    NewsletterSubscriber,
    User,
)
from routers.blogs import build_blog_slug

DEMO_PASSWORD = "password123"

SEED_USERS = [
    {
        "username": "ananya_writes",
        "email": "ananya.demo@papertrail.local",
        "display_name": "Ananya Rao",
        "bio": "Design essays, mindful routines, and slow-living reflections.",
        "location": "Bengaluru, India",
        "website": "https://ananyarao.example",
    },
    {
        "username": "dev_arjun",
        "email": "arjun.demo@papertrail.local",
        "display_name": "Arjun Mehta",
        "bio": "Backend engineer writing about Python, AI systems, and simple architecture.",
        "location": "Hyderabad, India",
        "website": "https://arjunmehta.example",
    },
    {
        "username": "maya_travels",
        "email": "maya.demo@papertrail.local",
        "display_name": "Maya Nair",
        "bio": "Collecting quiet train rides, coastal towns, and street food stories.",
        "location": "Kochi, India",
        "website": "https://mayatravels.example",
    },
    {
        "username": "kabir_cinema",
        "email": "kabir.demo@papertrail.local",
        "display_name": "Kabir Verma",
        "bio": "Film notes, soundtracks, and why certain scenes stay with us for years.",
        "location": "Mumbai, India",
        "website": "https://kabircinema.example",
    },
    {
        "username": "tara_ideas",
        "email": "tara.demo@papertrail.local",
        "display_name": "Tara Iyer",
        "bio": "Exploring education, curiosity, and building tiny useful tools.",
        "location": "Chennai, India",
        "website": "https://taraiyer.example",
    },
]

SEED_BLOGS = [
    {
        "author": "ananya_writes",
        "title": "The Ten-Minute Morning Reset",
        "category": "Lifestyle",
        "cover_image": "assets/covers/editorial-desk.svg",
        "excerpt": "How ten calm minutes before opening your phone can change the tone of an entire day.",
        "content": (
            "Most mornings begin in a rush of notifications, headlines, and half-finished to-do lists. "
            "Three months ago, I tried a simple experiment: keep the phone across the room for the first ten minutes after waking.\n\n"
            "In those ten minutes, I open a window, drink a glass of water, and write three short lines in a paper notebook. "
            "Nothing profound — just what I notice and what actually matters today.\n\n"
            "The surprise wasn't extra productivity. It was quietness. Decisions felt less urgent, focus lasted longer, "
            "and small interruptions stopped derailing the morning."
        ),
        "days_ago": 1,
    },
    {
        "author": "ananya_writes",
        "title": "Why Paper Notebooks Still Beat Apps",
        "category": "Personal",
        "cover_image": "assets/covers/terracotta-dawn.svg",
        "excerpt": "Digital tools are brilliant for searching. Paper is unmatched for actually thinking.",
        "content": (
            "Every year I try a sleeker note-taking app, and every year I quietly drift back to a ruled notebook and a cheap gel pen.\n\n"
            "When you write by hand, you can't copy-paste or endlessly reorganize folders. You have to sit with a thought long enough to shape it.\n\n"
            "My system now is intentionally tiny: messy thinking happens on paper, and only the ideas worth keeping graduate to Papertrail."
        ),
        "days_ago": 4,
    },
    {
        "author": "dev_arjun",
        "title": "Building Calm APIs with FastAPI",
        "category": "Technology",
        "cover_image": "assets/covers/botanical-sage.svg",
        "excerpt": "Clear routes, typed schemas, and predictable errors beat clever abstractions every time.",
        "content": (
            "FastAPI shines when you keep the structure boring and readable. Separate your database models from your Pydantic response schemas, "
            "group routes by domain, and keep helper functions small.\n\n"
            "Whenever a bug shows up six months later, you'll thank yourself for explicit names and zero magic middleware.\n\n"
            "Start with SQLite while learning, design clean foreign keys from day one, and add migrations as your app grows."
        ),
        "days_ago": 1,
    },
    {
        "author": "dev_arjun",
        "title": "Local-First AI Tools for Writers",
        "category": "Technology",
        "cover_image": "assets/covers/editorial-desk.svg",
        "excerpt": "What happens when AI helps you outline and polish without taking over your voice?",
        "content": (
            "The best writing assistants feel like a thoughtful editor sitting across the table — never a ghostwriter replacing you.\n\n"
            "Use AI to break blank-page paralysis, test alternate titles, and spot repetitive paragraphs. Then rewrite the final lines yourself so every sentence sounds human.\n\n"
            "Your rough drafts carry the exact perspective readers actually follow you for."
        ),
        "days_ago": 3,
    },
    {
        "author": "maya_travels",
        "title": "Slow Trains Along the Konkan Coast",
        "category": "Travel",
        "cover_image": "assets/covers/botanical-sage.svg",
        "excerpt": "Misty bridges, green hills, and steaming chai through a fogged-up window.",
        "content": (
            "There is no faster way to reset your sense of time than booking a daytime window seat along the Konkan railway right after the monsoon.\n\n"
            "The train slips out of dark tunnels into valleys glowing with wet emerald fields, crossing rivers that seem to stretch into the clouds.\n\n"
            "Nobody is racing the clock. People share snacks, trade station recommendations, and watch the landscape unfold one kilometer at a time."
        ),
        "days_ago": 2,
    },
    {
        "author": "maya_travels",
        "title": "A Quiet Weekend in Fort Kochi",
        "category": "Travel",
        "cover_image": "assets/covers/terracotta-dawn.svg",
        "excerpt": "Painted walls, late-afternoon sea breezes, and bookshops tucked behind rain trees.",
        "content": (
            "Skip the tight itinerary if you visit Fort Kochi. Walk slowly toward the harbor before sunset, stop for cardamom tea in a corner cafe, "
            "and let the streets decide where you turn next.\n\n"
            "Every doorway seems to hold a story — old warehouses turned into art spaces, quiet courtyards, and fishing nets silhouetted against amber skies."
        ),
        "days_ago": 5,
    },
    {
        "author": "kabir_cinema",
        "title": "Soundtracks That Make a Scene Unforgettable",
        "category": "Entertainment",
        "cover_image": "assets/covers/terracotta-dawn.svg",
        "excerpt": "Why a single piano chord can linger longer than ten minutes of dialogue.",
        "content": (
            "Great film music never shouts over a scene — it holds the emotional air inside it. Think of how a quiet motif returning in the final act "
            "can say everything the characters leave unspoken.\n\n"
            "Next time you rewatch a favorite movie, pay attention to the silence right before the score enters. That pause is where the magic lives."
        ),
        "days_ago": 2,
    },
    {
        "author": "kabir_cinema",
        "title": "Five Cozy Rainy-Day Films to Rewatch",
        "category": "Entertainment",
        "cover_image": "assets/covers/editorial-desk.svg",
        "excerpt": "Warm cinematography, gentle humor, and stories that feel like a long conversation.",
        "content": (
            "When the rain settles in for the evening, I skip high-stakes thrillers and reach for films built on small kindnesses and vivid rooms.\n\n"
            "The best comfort movies reward patience. You notice a new background detail, a witty line, or a glance you missed the first time around."
        ),
        "days_ago": 6,
    },
    {
        "author": "tara_ideas",
        "title": "Learning Faster by Publishing Small Drafts",
        "category": "Ideas",
        "cover_image": "assets/covers/botanical-sage.svg",
        "excerpt": "Sharing work-in-progress ideas invites feedback and builds momentum far faster than waiting for perfection.",
        "content": (
            "We often wait until we feel like experts before writing anything down. In reality, writing is how you discover what you actually understand.\n\n"
            "Publish a short 300-word note on one concept you learned this week. Explain it simply, link your examples, and revisit it a month later.\n\n"
            "Small consistent posts compound faster than one imaginary masterpiece stuck in Drafts."
        ),
        "days_ago": 1,
    },
    {
        "author": "tara_ideas",
        "title": "The Joy of Building Tiny Useful Tools",
        "category": "Ideas",
        "cover_image": "assets/covers/editorial-desk.svg",
        "excerpt": "Not every project needs to become a startup. Solving one small annoyance is enough.",
        "content": (
            "Some of the most satisfying software projects take a single weekend to build and serve ten people really well.\n\n"
            "A habit tracker, a reading list organizer, or a tiny newsletter studio teaches you far more about real design than endlessly reading tutorials."
        ),
        "days_ago": 3,
    },
]


def run_seed() -> None:
    db = SessionLocal()
    try:
        user_map = {}
        created_users = 0

        for udata in SEED_USERS:
            existing = db.query(User).filter(User.username == udata["username"]).first()
            if not existing:
                existing = User(
                    username=udata["username"],
                    email=udata["email"],
                    hashed_password=hash_password(DEMO_PASSWORD),
                    is_verified=True,
                    display_name=udata["display_name"],
                    bio=udata["bio"],
                    location=udata["location"],
                    website=udata["website"],
                )
                db.add(existing)
                db.commit()
                db.refresh(existing)
                created_users += 1
            user_map[udata["username"]] = existing

        now = datetime.utcnow()
        created_blogs = 0
        seeded_blog_objs = []

        for bdata in SEED_BLOGS:
            owner = user_map[bdata["author"]]
            existing_blog = (
                db.query(Blog)
                .filter(Blog.owner_id == owner.id, Blog.title == bdata["title"])
                .first()
            )
            if not existing_blog:
                ts = now - timedelta(days=bdata["days_ago"])
                existing_blog = Blog(
                    title=bdata["title"],
                    content=bdata["content"],
                    excerpt=bdata["excerpt"],
                    category=bdata["category"],
                    status="published",
                    cover_image=bdata["cover_image"],
                    images="[]",
                    is_spam=False,
                    spam_score=0,
                    spam_reason="",
                    moderation_status="approved",
                    owner_id=owner.id,
                    created_at=ts,
                    updated_at=ts,
                )
                db.add(existing_blog)
                db.commit()
                db.refresh(existing_blog)
                existing_blog.slug = build_blog_slug(owner.username, existing_blog.id)
                db.commit()
                db.refresh(existing_blog)
                created_blogs += 1
            seeded_blog_objs.append(existing_blog)

        # Mutual follow pairs between demo users
        follow_pairs = [
            ("ananya_writes", "dev_arjun"),
            ("dev_arjun", "ananya_writes"),
            ("ananya_writes", "maya_travels"),
            ("maya_travels", "ananya_writes"),
            ("dev_arjun", "tara_ideas"),
            ("tara_ideas", "dev_arjun"),
            ("maya_travels", "kabir_cinema"),
            ("kabir_cinema", "maya_travels"),
            ("tara_ideas", "ananya_writes"),
            ("kabir_cinema", "dev_arjun"),
        ]
        for f_name, t_name in follow_pairs:
            f_u, t_u = user_map[f_name], user_map[t_name]
            exists = db.query(Follow).filter(Follow.follower_id == f_u.id, Follow.following_id == t_u.id).first()
            if not exists:
                db.add(Follow(follower_id=f_u.id, following_id=t_u.id))

        # Sample likes & bookmarks
        if seeded_blog_objs:
            like_specs = [
                ("dev_arjun", seeded_blog_objs[0].id),
                ("maya_travels", seeded_blog_objs[0].id),
                ("ananya_writes", seeded_blog_objs[2].id),
                ("tara_ideas", seeded_blog_objs[2].id),
                ("ananya_writes", seeded_blog_objs[4].id),
                ("kabir_cinema", seeded_blog_objs[4].id),
                ("dev_arjun", seeded_blog_objs[8].id),
                ("maya_travels", seeded_blog_objs[6].id),
            ]
            for uname, bid in like_specs:
                u = user_map[uname]
                if not db.query(BlogLike).filter(BlogLike.user_id == u.id, BlogLike.blog_id == bid).first():
                    db.add(BlogLike(user_id=u.id, blog_id=bid))

            # Sample comment with @mention
            first_blog = seeded_blog_objs[0]
            if not db.query(Comment).filter(Comment.blog_id == first_blog.id).first():
                c1 = Comment(
                    blog_id=first_blog.id,
                    author_id=user_map["dev_arjun"].id,
                    content="Love this ten-minute reset idea! @ananya_writes do you journal every morning or just weekdays?",
                    status="approved",
                )
                db.add(c1)
                db.commit()
                db.refresh(c1)
                db.add(
                    Comment(
                        blog_id=first_blog.id,
                        author_id=user_map["ananya_writes"].id,
                        parent_id=c1.id,
                        content="Thanks @dev_arjun! Mostly weekdays, and longer slow pages on Sundays.",
                        status="approved",
                    )
                )

            # Sample newsletter subscription
            sub_email = user_map["dev_arjun"].email
            if not db.query(NewsletterSubscriber).filter(
                NewsletterSubscriber.owner_id == user_map["ananya_writes"].id,
                NewsletterSubscriber.email == sub_email,
            ).first():
                db.add(
                    NewsletterSubscriber(
                        owner_id=user_map["ananya_writes"].id,
                        email=sub_email,
                        name="Arjun Mehta",
                        status="active",
                    )
                )

        # Sample mutual DM conversation
        if not db.query(DirectMessage).filter(
            DirectMessage.sender_id == user_map["ananya_writes"].id,
            DirectMessage.receiver_id == user_map["dev_arjun"].id,
        ).first():
            db.add(
                DirectMessage(
                    sender_id=user_map["ananya_writes"].id,
                    receiver_id=user_map["dev_arjun"].id,
                    content="Loved your FastAPI post! Really clean breakdown.",
                    is_read=True,
                )
            )
            db.add(
                DirectMessage(
                    sender_id=user_map["dev_arjun"].id,
                    receiver_id=user_map["ananya_writes"].id,
                    content="Thank you! Excited to read your next Lifestyle piece.",
                    is_read=False,
                )
            )

        db.commit()
        total_users = db.query(User).count()
        total_blogs = db.query(Blog).count()
        print(f"Seed complete! Added {created_users} users, {created_blogs} blogs.")
        print(f"Totals in DB: {total_users} users, {total_blogs} blogs.")
        print(f"Demo account password for seeded users: {DEMO_PASSWORD}")
    finally:
        db.close()


if __name__ == "__main__":
    run_seed()
