"""PostgreSQL connection and explicit checksummed application migrations."""
import hashlib
from contextlib import contextmanager
from importlib.resources import files
from urllib.parse import parse_qs, urlparse

import psycopg
from psycopg.conninfo import conninfo_to_dict
from psycopg.rows import dict_row

LOCK_ID = 72637901


class MigrationError(RuntimeError):
    pass


class PostgresDatabase:
    def __init__(self, url):
        if not url.startswith(('postgresql://', 'postgres://')):
            raise ValueError('DATABASE_URL must contain only a PostgreSQL URL starting with postgresql://')
        try:
            parsed = urlparse(url)
            if not parsed.hostname or (parsed.port is not None and not 1 <= parsed.port <= 65535):
                raise ValueError('Invalid database host or port')
            conninfo_to_dict(url)
        except (psycopg.ProgrammingError, ValueError):
            raise ValueError('DATABASE_URL is malformed; URL-encode password characters and check the connection string') from None
        self.url = url

    @contextmanager
    def connect(self):
        options = {} if 'sslmode' in parse_qs(urlparse(self.url).query) else {'sslmode': 'require'}
        db = psycopg.connect(self.url, row_factory=dict_row, connect_timeout=15, **options)
        try:
            with db:
                yield db
        finally:
            db.close()

    def migrate(self, plan=False):
        """Apply immutable migration files and their checksums in one transaction."""
        migrations = sorted((path for path in files('recy').joinpath('migrations').iterdir()
                             if path.name.endswith('.sql')), key=lambda path: path.name)
        with self.connect() as db:
            db.execute("SET LOCAL lock_timeout = '10s'")
            db.execute("SET LOCAL statement_timeout = '90s'")
            db.execute('SELECT pg_advisory_xact_lock(%s)', (LOCK_ID + 1,))
            exists = db.execute("SELECT to_regclass('recy.schema_migrations') AS name").fetchone()['name']
            applied = {row['version']: row['checksum'] for row in db.execute(
                'SELECT version,checksum FROM recy.schema_migrations')} if exists else {}
            pending = []
            for path in migrations:
                sql = path.read_text()
                checksum = hashlib.sha256(sql.encode()).hexdigest()
                if path.name in applied:
                    if applied[path.name] != checksum:
                        raise MigrationError('Applied migration checksum mismatch: ' + path.name)
                else:
                    pending.append((path.name, checksum, sql))
            if plan:
                return {'pending': [row[0] for row in pending], 'applied': sorted(applied)}
            if not db.execute("SELECT to_regclass('auth.users') AS name").fetchone()['name']:
                raise MigrationError('Application migration requires Supabase auth.users (or the test-only Auth stub)')
            db.execute('CREATE SCHEMA IF NOT EXISTS recy')
            db.execute('''CREATE TABLE IF NOT EXISTS recy.schema_migrations (
                version text PRIMARY KEY, checksum text NOT NULL,
                applied_at timestamptz NOT NULL DEFAULT now())''')
            db.execute('REVOKE ALL ON recy.schema_migrations FROM PUBLIC')
            for version, checksum, sql in pending:
                db.execute(sql)
                db.execute('INSERT INTO recy.schema_migrations(version,checksum) VALUES (%s,%s)',
                           (version, checksum))
            return {'applied': [row[0] for row in pending]}
