import logging
import smtplib
import ssl
from email.message import EmailMessage

from app.core.config import settings

logger = logging.getLogger(__name__)


def send_password_reset(email: str, token: str) -> None:
    link = f"{settings.oauth_public_origin}/reset-password#token={token}"
    message = EmailMessage()
    message["From"] = settings.smtp_from
    message["To"] = email
    message["Subject"] = "Восстановление пароля DocuMind"
    message.set_content(
        f"Чтобы задать новый пароль, откройте ссылку:\n{link}\n\n"
        "Ссылка действует 20 минут. Если вы не запрашивали новый пароль, проигнорируйте это письмо."
    )
    context = ssl.create_default_context()
    try:
        server = (
            smtplib.SMTP_SSL(
                settings.smtp_host, settings.smtp_port, context=context, timeout=10
            )
            if settings.smtp_use_ssl
            else smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=10)
        )
        with server:
            if not settings.smtp_use_ssl:
                server.starttls(context=context)
            if settings.smtp_username:
                server.login(
                    settings.smtp_username, settings.smtp_password.get_secret_value()
                )
            server.send_message(message)
    except (OSError, smtplib.SMTPException):
        logger.warning("SMTP did not accept a password reset email")
