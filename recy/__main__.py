import argparse
import json
import sys

from .backend import get_database
from .http_support import APIError


def main():
    parser = argparse.ArgumentParser(description="Recy bottle bag rewards application")
    sub = parser.add_subparsers(dest="command", required=True)
    migration = sub.add_parser('migrate', help='Apply versioned PostgreSQL application migrations')
    migration.add_argument('--plan', action='store_true', help='Show pending migrations without changing tables')
    worker = sub.add_parser('work', help='Process durable application recovery jobs')
    worker.add_argument('--once', action='store_true')
    worker.add_argument('--limit', type=int, default=20)
    worker.add_argument('--poll-seconds', type=int, default=5)
    staff = sub.add_parser('grant-staff', help='Owner-only initial staff provisioning using database credentials')
    staff.add_argument('--auth-user-id', required=True)
    staff.add_argument('--role', choices=['administrator','payout_processor','operations_reviewer','collector','depot_receiver'], default='administrator')
    args = parser.parse_args()
    try:
        database = get_database()
        if args.command == 'work':
            from .app_service import AppService
            from .worker import run_jobs, run_forever
            if not 1<=args.limit<=100 or not 1<=args.poll_seconds<=30:
                raise ValueError('Worker limit must be 1–100 and poll interval 1–30 seconds')
            if args.once:result=run_jobs(AppService(database),args.limit)
            else:
                run_forever(args.poll_seconds)
                return
        elif args.command == 'grant-staff':
            from .http_support import identifier
            target=identifier(args.auth_user_id)
            with database.connect() as c:
                profile=c.execute('SELECT id FROM app.profiles WHERE auth_user_id=%s',(target,)).fetchone()
                if not profile:raise ValueError('The verified user must sign in to provision a profile first')
                c.execute('''INSERT INTO app.staff_roles(user_id,role,granted_by) VALUES (%s,%s,%s)
                    ON CONFLICT (user_id,role) WHERE revoked_at IS NULL DO NOTHING''',(profile['id'],args.role,profile['id']))
                from .app_service import AppService
                AppService.audit(c,'system',None,'initial_staff_granted','profile',profile['id'],{'role':args.role})
            result={'granted':args.role,'user_id':str(profile['id'])}
        elif args.command == 'migrate':
            if not hasattr(database, 'migrate'):
                raise ValueError('migrate requires DATABASE_URL for PostgreSQL')
            result = database.migrate(plan=args.plan)
        else:
            raise ValueError('Unsupported command')
        print(json.dumps(result, indent=2, ensure_ascii=False))
    except (RuntimeError, ValueError, OSError, APIError) as exc:
        print("Error: %s" % exc, file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
