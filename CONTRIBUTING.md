# Contributing to Papertrail

Thank you for helping make **Papertrail** better! Every bug report, idea, doc improvement, and pull request is welcome.

## Getting Started
1. Fork the repository and create a feature branch:
   ```bash
   git checkout -b feature/your-awesome-idea
   ```
2. Set up the backend & seed sample data:
   ```bash
   cd backend
   python3 -m venv venv
   source venv/bin/activate
   pip install -r requirements.txt
   python seed.py
   uvicorn main:app --reload
   ```
3. Serve the frontend:
   ```bash
   cd ..
   python3 -m http.server 5500
   ```

## Guidelines
- Keep secrets (`backend/.env`), local databases (`backend/papertrail.db`), virtual environments (`backend/venv/`), and uploaded media (`backend/uploads/`) **out of Git**.
- Follow existing FastAPI router structure and Pydantic v2 schema separation (`*Create`, `*Update`, `*Response`).
- Before opening a PR, verify:
  - Backend imports cleanly (`python -c "import main"`)
  - Frontend JavaScript passes syntax checks (`node --check main.js`)
  - Responsive layout works on Mobile, Tablet, and Laptop viewports.

## Reporting Bugs & Requesting Features
Use the GitHub Issue templates under `.github/ISSUE_TEMPLATE/` so we can reproduce and prioritize quickly.
