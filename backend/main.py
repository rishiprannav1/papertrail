from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from database import engine, Base
import models
from routers import blogs, auth

# Create SQLite tables automatically (users + blogs)
Base.metadata.create_all(bind=engine)

app = FastAPI(title="Papertrail Backend API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Register routers
app.include_router(auth.router)
app.include_router(blogs.router)


@app.get("/")
def home():
    return {"message": "Welcome to Papertrail Backend!"}


@app.get("/about")
def about():
    return {
        "project": "Papertrail",
        "description": "A blogging platform",
        "backend": "FastAPI"
    }