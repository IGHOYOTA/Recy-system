"""Require the PostgreSQL application database."""
import os

def get_database():
    url = os.environ.get("DATABASE_URL")
    if not url:
        raise RuntimeError("DATABASE_URL is required for the application")
    from .postgres import PostgresDatabase
    return PostgresDatabase(url)
