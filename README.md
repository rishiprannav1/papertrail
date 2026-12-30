<div align="center">

<img src="assets/github-banner.svg" alt="Papertrail — Editorial Writing Studio Banner" width="100%" />

<br />
<br />

<p>
  <a href="https://github.com/rishiprannav1/papertrail/actions"><img src="https://img.shields.io/badge/CI-GitHub%20Actions-1b4d3e?style=for-the-badge&logo=githubactions&logoColor=white" alt="CI" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-b85c38?style=for-the-badge" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/Backend-FastAPI-009688?style=for-the-badge&logo=fastapi&logoColor=white" alt="FastAPI" />
  <img src="https://img.shields.io/badge/Database-SQLite%20%2B%20SQLAlchemy-003B57?style=for-the-badge&logo=sqlite&logoColor=white" alt="SQLite" />
  <img src="https://img.shields.io/badge/Frontend-Vanilla%20HTML%20%2F%20CSS%20%2F%20JS-161614?style=for-the-badge&logo=javascript&logoColor=F7DF1E" alt="Vanilla JS" />
  <img src="https://img.shields.io/badge/Auth-JWT%20%2B%20Gmail%20OTP-1b4d3e?style=for-the-badge&logo=gmail&logoColor=white" alt="JWT + OTP" />
</p>

<h3>A magazine-grade editorial blogging studio meets a modern social reading platform.</h3>
<p>
  Inspired by <strong>Substack</strong>, <strong>Kinfolk</strong>, <strong>Instagram</strong>, and <strong>YouTube</strong> — built with zero frontend frameworks and a clean, modular FastAPI backend.
</p>

<p>
  <a href="#-features">Features</a> •
  <a href="#-architecture">Architecture</a> •
  <a href="#-quickstart">Quickstart</a> •
  <a href="#-api-reference">API Reference</a> •
  <a href="#-roadmap">Roadmap</a> •
  <a href="#-license">License</a>
</p>

</div>

---

## ✨ Why Papertrail?

Papertrail isn't just a CRUD blog app — it's a **complete publishing, social, moderation, AI, and newsletter ecosystem** packed into a fast, zero-bloat stack that runs locally in under 60 seconds.

<table>
  <tr>
    <td width="33%" valign="top">
      <h4>✍️ Editorial Writing Room</h4>
      <p>Distraction-free composer with dynamic custom topics, live word count, reading-time estimates, <strong>Schedule later</strong> (<code>+1h / +3h / +6h / +24h</code>), and auto-publishing.</p>
    </td>
    <td width="33%" valign="top">
      <h4>🖼️ Drag &amp; Drop Media</h4>
      <p>3 built-in editorial SVG covers, drag-and-drop cover uploads, multi-photo uploads (up to 10/post), thumbnail <strong>drag-to-reorder</strong>, and a full-screen lightbox.</p>
    </td>
    <td width="33%" valign="top">
      <h4>🤖 AI Blog Creator Chatbot</h4>
      <p>Floating bottom-right assistant that turns prompts into complete, saved blogs automatically. Works out of the box and upgrades to <strong>Gemini 2.5 Flash</strong> via <code>.env</code>.</p>
    </td>
  </tr>
  <tr>
    <td width="33%" valign="top">
      <h4>📱 YouTube Grid &amp; Swipe-Up Stream</h4>
      <p>3-column rectangular discovery grid feed that launches into a full-screen <strong>Reels-style vertical snap-scroll stream</strong> ranked by topic &amp; liked genres.</p>
    </td>
    <td width="33%" valign="top">
      <h4>💬 Instagram-Style Social Graph</h4>
      <p>Public profiles, <strong>Members directory</strong> with live count, followers/following, <strong>mutual-only Direct Messages</strong>, likes, bookmarks, and <strong><code>@mention</code> autocomplete</strong>.</p>
    </td>
    <td width="33%" valign="top">
      <h4>🛡️ Moderation &amp; Spam Filter</h4>
      <p>Automatic 0–100 heuristic spam scoring on blogs &amp; comments (keywords, links, caps, duplicates, bursts) with a Moderation Queue and one-click workspace rescan.</p>
    </td>
  </tr>
  <tr>
    <td width="33%" valign="top">
      <h4>🔔 Notifications &amp; Article Alerts</h4>
      <p>In-app inbox, browser Web Push notifications, Gmail SMTP delivery, per-type preferences, and keyword/category <strong>News Article Alerts</strong>. Likes stay in-app (no Gmail spam!).</p>
    </td>
    <td width="33%" valign="top">
      <h4>📰 Newsletter Studio</h4>
      <p>Compose from existing stories, schedule or send now, one-click <strong>reader self-subscribe</strong>, subscriber manager, and open/click delivery analytics with tracking pixels.</p>
    </td>
    <td width="33%" valign="top">
      <h4>🔗 Slugs &amp; Content Distribution</h4>
      <p>Clean shareable <strong><code>#/username/blog_id</code></strong> links with brand SVG share icons for <strong>WhatsApp, X, LinkedIn, Reddit, Telegram</strong>, and Copy link.</p>
    </td>
  </tr>
</table>

---

## 🎨 Built-in Editorial Cover Art

Papertrail ships with 3 handcrafted, lightweight SVG editorial covers ready to use offline:

<p align="center">
  <img src="assets/covers/editorial-desk.svg" alt="Editorial Desk Cover" width="32%" />
  <img src="assets/covers/botanical-sage.svg" alt="Botanical Sage Cover" width="32%" />
  <img src="assets/covers/terracotta-dawn.svg" alt="Terracotta Dawn Cover" width="32%" />
</p>

---

## 🏛️ Architecture

<p align="center">
  <img src="assets/architecture.svg" alt="Papertrail System Architecture" width="100%" />
</p>

### Responsive Design System
- **Laptop / Desktop (`>= 1025px`):** Sticky `260px` sidebar, spacious `1280px` editorial workspace, 3-column story & YouTube-style feed grids.
- **Tablet (`769px – 1024px`):** Slimmer `220px` sidebar, 2-column grids, viewport-fitted modals.
- **Mobile App (`<= 768px`):** Slide-over drawer (`z-index: 960`), modals stacking cleanly above (`1100`), fixed **bottom app nav bar** (`Stories`, `Feed`, `Write`, `Saved`, `Profile`), horizontal scrollable chips, and strict viewport containment.

---

## 🗄️ Database Schema (14 SQLite Tables)

Auto-created and safely auto-migrated on startup via `ensure_columns()` in `backend/main.py` — no manual migrations needed:

| Group | Tables |
|---|---|
| **Core & Auth** | `users`, `email_verifications`, `blogs` (with `slug`, `scheduled_at`, `cover_image`, `images`, spam fields) |
| **Discussion & Safety** | `comments` (self-referential `parent_id` for nested replies, `@mentions`, moderation) |
| **Social Graph** | `follows`, `blog_likes`, `bookmarks`, `direct_messages` (mutual-only) |
| **Notifications & Alerts** | `notifications`, `notification_preferences`, `article_alerts` |
| **Newsletters** | `newsletter_subscribers`, `newsletters`, `newsletter_deliveries` |

---

## 🚀 Quickstart

### 1. Clone the repository
```bash
git clone https://github.com/rishiprannav1/papertrail.git
cd papertrail
```

### 2. Set up & start the FastAPI backend
```bash
cd backend
python3 -m venv venv
source venv/bin/activate        # Windows: venv\Scripts\activate
pip install -r requirements.txt
```

Create `backend/.env` (never commit this file!):
```env
GMAIL_USER=yourname@gmail.com
GMAIL_APP_PASSWORD=your_16_char_app_password
# Optional — upgrades the built-in AI blog creator to Gemini 2.5 Flash:
GEMINI_API_KEY=your_gemini_api_key
```

*(Optional)* Seed 5 demo writers, 10 rich blogs, mutual follows, likes, `@mention` comments, and DMs:
```bash
python seed.py
# Demo account password for seeded users: password123
```

Start the server:
```bash
uvicorn main:app --reload
```
Interactive Swagger API docs are live at **`http://127.0.0.1:8000/docs`**.

### 3. Launch the frontend (in a new terminal)
```bash
cd ..
python3 -m http.server 5500
```
Open **`http://127.0.0.1:5500`** in your browser.

---

## 📡 API Reference

| Router | Key Endpoints |
|---|---|
| **`/auth`** | `POST /send-otp` • `POST /verify-otp` • `POST /register` • `POST /login` • `GET /me` |
| **`/blogs`** | `GET /` • `POST /` • `GET /{id}` • `GET /slug/{username}/{id}` • `PUT /{id}` • `PATCH /{id}/publish` • `PATCH /{id}/moderate` • `POST /publish-due` • `POST /upload-cover` • `POST /upload-images` • `DELETE /{id}` |
| **`/comments`** | `GET /blogs/{id}/comments` • `POST /blogs/{id}/comments` • `PUT /comments/{id}` • `PATCH /comments/{id}/moderate` • `PATCH /comments/{id}/report` • `DELETE /comments/{id}` |
| **`/moderation`** | `GET /queue` • `POST /scan` |
| **`/community`** | `GET /feed` • `GET /bookmarks` • `GET /likes` • `POST /blogs/{id}/like` • `POST /blogs/{id}/bookmark` • `GET/PUT /profile/me` • `GET /profiles/{username}` • `POST /profiles/{id}/follow` • `GET /profiles/{id}/followers` • `GET /profiles/{id}/following` • `GET /writers` |
| **`/messages`** | `GET /conversations` • `GET /unread-count` • `GET /{user_id}` • `POST /{user_id}` *(mutual followers only)* |
| **`/chat`** | `POST /` *(AI assistant + automatic blog creation)* |
| **`/notifications`** | `GET /` • `PATCH /{id}/read` • `PATCH /read-all` • `GET/PUT /preferences` • `POST /test-push` • `GET/POST /alerts` • `PATCH /alerts/{id}/toggle` • `DELETE /alerts/{id}` |
| **`/newsletters`** | `GET/POST /` • `PUT/DELETE /{id}` • `POST /{id}/send` • `POST /{id}/schedule` • `POST /dispatch-due` • `GET /{id}/analytics` • `GET /{id}/track/open` • `POST /{id}/track/click` • `POST /subscribe/{author_id}` • `GET/POST/DELETE /subscribers` |

---

## 📁 Repository Structure

```text
papertrail/
├── index.html                  # App shell, modals, feed, swipe-up stream, DMs, newsletters, AI FAB
├── style.css                   # White editorial theme & responsive Mobile/Tablet/Laptop system
├── main.js                     # SPA router, Fetch client, drag & drop, @mentions, swipe-up engine
├── LICENSE                     # MIT License
├── CONTRIBUTING.md             # Contribution guidelines
├── SECURITY.md                 # Security practices & vulnerability reporting
├── CODE_OF_CONDUCT.md          # Community standards
├── .github/
│   ├── workflows/ci.yml        # Automated Python + JS syntax CI
│   └── ISSUE_TEMPLATE/         # Bug report & feature request templates
├── assets/
│   ├── github-banner.svg       # Custom README hero banner
│   ├── architecture.svg        # System architecture diagram
│   ├── papertrail-logo.svg     # Brand mark & browser favicon
│   └── covers/                 # 3 built-in default SVG editorial covers
└── backend/
    ├── main.py                 # FastAPI app, CORS, StaticFiles, auto-migrations
    ├── database.py             # SQLite engine & get_db()
    ├── models.py               # 14 SQLAlchemy ORM models
    ├── schemas.py              # Pydantic v2 schemas
    ├── auth.py                 # bcrypt + HS256 JWT
    ├── email_utils.py          # Gmail SMTP + OTP helper
    ├── spam_filter.py          # 0–100 heuristic spam detector
    ├── seed.py                 # Idempotent demo data seeder
    ├── requirements.txt
    └── routers/                # 8 modular API routers
```

---

## 🗺️ Roadmap

- [x] Gmail OTP authentication + JWT sessions
- [x] Blog CRUD, custom categories, daily writing spark & Workspace settings
- [x] Spam filtering engine + Moderation queue + full workspace rescan
- [x] Threaded comments, nested replies, and `@mention` autocomplete
- [x] Community Reader, YouTube-style grid Feed, and Reels swipe-up story stream
- [x] Profiles, followers/following, Members directory, likes, bookmarks & similar-story recommendations
- [x] Mutual-only Direct Messages
- [x] Schedule later (`+1/+3/+6/+24 hr`) + auto-publishing
- [x] Shareable `#/username/blog_id` slug URLs + brand SVG social share icons
- [x] Default covers + drag-and-drop multi-image upload & reordering + lightbox
- [x] Floating AI blog-creator chatbot (built-in + optional Gemini 2.5 Flash)
- [x] Notifications, News Article Alerts, Email & Web Push, Newsletter Studio & Analytics
- [ ] Rich text / Markdown toolbar & live preview
- [ ] Audio *"Listen to story"* narration & Dark/Sepia reading themes
- [ ] Move `SECRET_KEY` to `.env` & deploy with PostgreSQL (Render + Vercel)

---

## 🤝 Contributing & Security

Contributions are welcome! Please read [CONTRIBUTING.md](CONTRIBUTING.md), [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md), and [SECURITY.md](SECURITY.md) before opening a pull request.

## 📄 License

This project is licensed under the **MIT License** — see [LICENSE](LICENSE) for details.

<div align="center">
  <br />
  <p>Crafted with care by <strong><a href="https://github.com/rishiprannav1">Rishi Prannav</a></strong> · Star ⭐ this repo if you liked Papertrail!</p>
</div>
