import os
import secrets
import smtplib
import ssl
from email.message import EmailMessage
from pathlib import Path
from typing import Optional, Tuple
from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent / ".env", override=True)


def generate_otp() -> str:
    return str(secrets.randbelow(900000) + 100000)


def send_email(
    to_email: str,
    subject: str,
    text_body: str,
    html_body: Optional[str] = None,
) -> Tuple[bool, str]:
    """
    Send an email using Gmail SMTP configured in backend/.env.
    Returns (success, error_message) so notifications & newsletters never crash on SMTP issues.
    """
    gmail_user = os.getenv("GMAIL_USER", "").strip()
    gmail_password = os.getenv("GMAIL_APP_PASSWORD", "").replace(" ", "").strip()

    if not gmail_user or not gmail_password:
        return False, "GMAIL_USER or GMAIL_APP_PASSWORD is missing in backend/.env"

    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = f"Papertrail <{gmail_user}>"
    msg["To"] = to_email
    msg.set_content(text_body)
    if html_body:
        msg.add_alternative(html_body, subtype="html")

    try:
        context = ssl.create_default_context()
        with smtplib.SMTP("smtp.gmail.com", 587, timeout=20) as server:
            server.ehlo()
            server.starttls(context=context)
            server.ehlo()
            server.login(gmail_user, gmail_password)
            server.send_message(msg)
        return True, ""
    except Exception as exc:
        return False, str(exc)[:250]


def send_otp_email(to_email: str, otp: str) -> None:
    text = (
        f"Welcome to Papertrail!\n\n"
        f"Your 6-digit verification code is: {otp}\n\n"
        f"This code expires in 10 minutes. If you didn't request this, you can ignore this email."
    )
    ok, err = send_email(to_email, "Your Papertrail Verification Code", text)
    if not ok:
        raise RuntimeError(err)
