from datetime import datetime, timedelta
from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy.orm import Session

from database import get_db
from models import User, EmailVerification
from schemas import (
    SendOTPRequest,
    VerifyOTPRequest,
    UserCreate,
    UserResponse,
    Token,
)
from auth import hash_password, verify_password, create_access_token, get_current_user
from email_utils import generate_otp, send_otp_email

router = APIRouter(prefix="/auth", tags=["Authentication"])
OTP_EXPIRE_MINUTES = 10


# Step 1: Send OTP to Gmail before account creation
@router.post("/send-otp")
def send_otp(payload: SendOTPRequest, db: Session = Depends(get_db)):
    email = payload.email.strip().lower()

    if not email or "@" not in email:
        raise HTTPException(status_code=400, detail="Please enter a valid Gmail address")

    existing_user = db.query(User).filter(User.email == email).first()
    if existing_user:
        raise HTTPException(status_code=400, detail="This Gmail is already registered. Please log in.")

    otp = generate_otp()
    expires_at = datetime.utcnow() + timedelta(minutes=OTP_EXPIRE_MINUTES)

    record = db.query(EmailVerification).filter(EmailVerification.email == email).first()
    if record:
        record.otp_code = otp
        record.expires_at = expires_at
        record.is_verified = False
    else:
        record = EmailVerification(
            email=email,
            otp_code=otp,
            expires_at=expires_at,
            is_verified=False,
        )
        db.add(record)

    db.commit()

    try:
        send_otp_email(email, otp)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to send OTP email: {exc}"
        )

    return {"message": "OTP sent to your Gmail"}


# Step 2: Verify the 6-digit OTP
@router.post("/verify-otp")
def verify_otp(payload: VerifyOTPRequest, db: Session = Depends(get_db)):
    email = payload.email.strip().lower()
    record = db.query(EmailVerification).filter(EmailVerification.email == email).first()

    if not record:
        raise HTTPException(status_code=404, detail="No OTP found for this Gmail. Please request a new one.")

    if not record.otp_code or record.otp_code != payload.otp.strip():
        raise HTTPException(status_code=400, detail="Invalid OTP code")

    if not record.expires_at or datetime.utcnow() > record.expires_at:
        raise HTTPException(status_code=400, detail="OTP has expired. Please resend OTP.")

    record.is_verified = True
    record.otp_code = None
    db.commit()

    return {"message": "Gmail verified successfully"}


# Step 3: Create the account (only allowed if Gmail is verified)
@router.post("/register", response_model=UserResponse, status_code=status.HTTP_201_CREATED)
def register(user_data: UserCreate, db: Session = Depends(get_db)):
    email = user_data.email.strip().lower()
    username = user_data.username.strip()

    verification = db.query(EmailVerification).filter(
        EmailVerification.email == email,
        EmailVerification.is_verified == True
    ).first()
    if not verification:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Please verify your Gmail with OTP before creating an account."
        )

    existing_user = db.query(User).filter(
        (User.username == username) | (User.email == email)
    ).first()
    if existing_user:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Username or email already registered"
        )

    new_user = User(
        username=username,
        email=email,
        hashed_password=hash_password(user_data.password),
        is_verified=True,
    )
    db.add(new_user)
    db.delete(verification)
    db.commit()
    db.refresh(new_user)
    return new_user


@router.post("/login", response_model=Token)
def login(
    form_data: OAuth2PasswordRequestForm = Depends(),
    db: Session = Depends(get_db)
):
    user = db.query(User).filter(User.username == form_data.username).first()
    if not user or not verify_password(form_data.password, user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect username or password",
            headers={"WWW-Authenticate": "Bearer"},
        )

    access_token = create_access_token(data={"sub": str(user.id)})
    return {"access_token": access_token, "token_type": "bearer"}


@router.get("/me", response_model=UserResponse)
def read_current_user(current_user: User = Depends(get_current_user)):
    return current_user
