"""Transactional application operations. Auth is verified before entering this layer."""
import hashlib
import re
from datetime import timedelta
from uuid import uuid4

from psycopg.types.json import Jsonb

from .http_support import APIError, digest, email, identifier, integer, require, text, timestamp, utcnow


class AppService:
    def __init__(self, database):
        require(hasattr(database, 'migrate'), 'Application APIs require PostgreSQL', 503, 'database_not_configured')
        self.db = database

    @staticmethod
    def audit(c, actor_type, actor_id, action, resource, resource_id, details=None):
        c.execute('INSERT INTO app.audit_events(actor_type,actor_id,action,resource_type,resource_id,redacted_details) VALUES (%s,%s,%s,%s,%s,%s)',
                  (actor_type,actor_id,action,resource,resource_id,Jsonb(details or {})))

    @staticmethod
    def wallet(c, user_id, lock=False):
        row = c.execute('SELECT * FROM app.wallets WHERE user_id=%s AND currency=\'CAD\'' +
                        (' FOR NO KEY UPDATE' if lock else ''), (user_id,)).fetchone()
        require(row is not None, 'Wallet is not provisioned', 409, 'wallet_unavailable')
        return row

    @staticmethod
    def balances(c, wallet_id):
        return c.execute('SELECT * FROM app.wallet_balances WHERE wallet_id=%s', (wallet_id,)).fetchone()

    @staticmethod
    def posting(c, kind, key, entries, session_id=None, payout_id=None):
        return c.execute('SELECT app.post_journal(%s,%s,%s,%s,%s) AS id',
                         (kind,key,Jsonb([{'account_id':str(a),'amount_cents':v} for a,v in entries]),session_id,payout_id)).fetchone()['id']

    def profile(self, user):
        auth_id = identifier(user.get('id'), 'user')
        require(user.get('email_confirmed_at') or user.get('phone_confirmed_at'),
                'Confirm your email or phone before continuing', 403, 'contact_unverified')
        with self.db.connect() as c:
            c.execute('SELECT pg_advisory_xact_lock(hashtextextended(%s,0))', ('profile:'+str(auth_id),))
            row = c.execute('SELECT * FROM app.profiles WHERE auth_user_id=%s', (auth_id,)).fetchone()
            if row is None:
                metadata = user.get('user_metadata') or {}
                first,last = text(metadata.get('first_name'), 'first_name', 100),text(metadata.get('last_name'), 'last_name', 100)
                row = c.execute('INSERT INTO app.profiles(auth_user_id,first_name,last_name) VALUES (%s,%s,%s) RETURNING *',
                                (auth_id,first,last)).fetchone()
            require(row['status']=='active', 'Account is unavailable', 403, 'account_disabled')
            if not c.execute('SELECT id FROM app.wallets WHERE user_id=%s', (row['id'],)).fetchone():
                w,a,r = uuid4(),uuid4(),uuid4()
                c.execute('INSERT INTO app.wallets(id,user_id,available_account_id,reserved_account_id) VALUES (%s,%s,%s,%s)', (w,row['id'],a,r))
                c.execute("INSERT INTO app.ledger_accounts(id,wallet_id,purpose) VALUES (%s,%s,'user_available'),(%s,%s,'user_reserved')", (a,w,r,w))
            row['full_name'] = row['first_name']+' '+row['last_name']
            return row

    def user_principal(self, auth, token, recent=False):
        user,auth_id,sid = auth.verify_user(token)
        with self.db.connect() as c:
            session = c.execute('SELECT created_at FROM auth.sessions WHERE id=%s AND user_id=%s', (sid,auth_id)).fetchone()
            require(session is not None, 'Session has ended; sign in again', 401, 'session_ended')
            bound = c.execute('SELECT id FROM app.machine_logins WHERE supabase_auth_session_id=%s', (sid,)).fetchone()
            require(not bound, 'Machine login cannot access user account operations', 403, 'machine_scope')
            if recent:
                require(utcnow()-session['created_at'] <= timedelta(minutes=15),
                        'Sign in again before this action', 401, 'reauthentication_required')
        return self.profile(user), user, sid

    def staff(self, profile, administrator=False):
        with self.db.connect() as c:
            row=c.execute('SELECT role FROM app.staff_roles WHERE user_id=%s AND revoked_at IS NULL' +
                          (" AND role='administrator'" if administrator else " AND role IN ('administrator','payout_processor')"), (profile['id'],)).fetchone()
        require(row is not None, 'Staff authorization required', 403, 'forbidden')

    def rate_limit(self, identity, remote, operation):
        # Persistent per-identity and per-peer budgets; raw email/IP is not stored.
        limited=False
        with self.db.connect() as c:
            c.execute('DELETE FROM app.auth_rate_limits WHERE expires_at<now()')
            for bucket,limit in ((operation+':identity:'+identity.casefold(),10), (operation+':peer:'+remote,60)):
                row=c.execute("""INSERT INTO app.auth_rate_limits(bucket,window_start,requests,expires_at)
                    VALUES (%s,date_trunc('minute',now()),1,date_trunc('minute',now())+interval '2 minutes')
                    ON CONFLICT (bucket,window_start) DO UPDATE SET requests=app.auth_rate_limits.requests+1
                    RETURNING requests""", (hashlib.sha256(bucket.encode()).hexdigest(),)).fetchone()
                limited = limited or row['requests']>limit
        require(not limited, 'Too many requests; try again shortly', 429, 'rate_limited')

    @staticmethod
    def session(c, session_id, user_id=None):
        row=c.execute('SELECT * FROM app.collection_sessions WHERE id=%s FOR NO KEY UPDATE', (identifier(session_id,'session_id'),)).fetchone()
        require(row and (user_id is None or row['user_id']==user_id), 'Session not found', 404, 'not_found')
        return row

    @staticmethod
    def replay(c, principal_type, principal_id, operation, key, body):
        key=text(key,'Idempotency-Key',150)
        scope=':'.join((principal_type,str(principal_id),operation,key))
        c.execute('SELECT pg_advisory_xact_lock(hashtextextended(%s,0))',(scope,))
        old=c.execute('''SELECT * FROM app.idempotency_requests WHERE principal_type=%s AND principal_id=%s
            AND operation=%s AND key=%s''', (principal_type,principal_id,operation,key)).fetchone()
        require(not old or old['request_hash']==digest(body), 'Idempotency key was used with different data',409,'idempotency_conflict')
        return old['resource_id'] if old else None

    @staticmethod
    def remember(c, kind, principal, operation, key, body, resource, resource_id):
        c.execute('''INSERT INTO app.idempotency_requests(principal_type,principal_id,operation,key,request_hash,
            resource_type,resource_id,expires_at) VALUES (%s,%s,%s,%s,%s,%s,%s,now()+interval '30 days')''',
                  (kind,principal,operation,key,digest(body),resource,resource_id))

    def start_bag_drop(self, user_id, body, key):
        count=body.get('bag_count',100)
        count=integer(count,'bag_count',1,100)
        normalized={'bag_count':count}
        with self.db.connect() as c:
            old=self.replay(c,'user',user_id,'bag_drop_start',key,normalized)
            if old:return c.execute('SELECT * FROM app.bag_drop_sessions WHERE id=%s',(old,)).fetchone()
            row=c.execute('''INSERT INTO app.bag_drop_sessions(user_id,expected_bag_count)
                VALUES (%s,%s) RETURNING *''',(user_id,count)).fetchone()
            self.remember(c,'user',user_id,'bag_drop_start',key,normalized,'bag_drop_session',row['id'])
            self.audit(c,'user',user_id,'bag_drop_started','bag_drop_session',row['id'],{'bag_count':count})
            return row

    def scan_bag_label(self, user_id, session_id, body):
        code=text(body.get('code'),'code',80).upper()
        require(re.fullmatch(r'[A-Z0-9-]{4,80}',code) is not None,'Invalid bag label barcode')
        with self.db.connect() as c:
            session=c.execute('SELECT * FROM app.bag_drop_sessions WHERE id=%s AND user_id=%s FOR UPDATE',
                              (identifier(session_id,'session_id'),user_id)).fetchone()
            require(session is not None,'Bag drop-off not found',404,'not_found')
            require(session['status']=='scanning','Bag drop-off is closed',409,'bag_drop_closed')
            existing=c.execute('SELECT * FROM app.bag_drop_items WHERE session_id=%s AND label_code=%s',
                               (session['id'],code)).fetchone()
            if existing:return existing
            scanned=c.execute('SELECT count(*) AS count FROM app.bag_drop_items WHERE session_id=%s',
                              (session['id'],)).fetchone()['count']
            require(scanned<session['expected_bag_count'],'All expected bags are already scanned',409,'bag_count_reached')
            label=c.execute('SELECT * FROM app.bag_labels WHERE code=%s FOR UPDATE',(code,)).fetchone()
            require(label is not None,'Bag label was not issued or is invalid',404,'bag_label_unknown')
            require(label['status']=='available','Bag label has already been used or is unavailable',409,'bag_label_used')
            item=c.execute('INSERT INTO app.bag_drop_items(session_id,label_code) VALUES (%s,%s) RETURNING scanned_at',
                           (session['id'],code)).fetchone()
            c.execute("UPDATE app.bag_labels SET status='reserved',reserved_session_id=%s WHERE code=%s",
                      (session['id'],code))
            self.audit(c,'user',user_id,'bag_label_scanned','bag_drop_session',session['id'],{'label_code':code})
            return {'session_id':session['id'],'label_code':code,'scanned_at':item['scanned_at']}

    def submit_bag_drop(self, user_id, session_id):
        with self.db.connect() as c:
            session=c.execute('SELECT * FROM app.bag_drop_sessions WHERE id=%s AND user_id=%s FOR UPDATE',
                              (identifier(session_id,'session_id'),user_id)).fetchone()
            require(session is not None,'Bag drop-off not found',404,'not_found')
            if session['status']=='submitted':return session
            require(session['status']=='scanning','Bag drop-off is closed',409,'bag_drop_closed')
            count=c.execute('SELECT count(*) AS count FROM app.bag_drop_items WHERE session_id=%s',
                            (session['id'],)).fetchone()['count']
            require(count>0,'Scan at least one bag label before ending the drop-off',409,'bag_count_mismatch')
            c.execute("UPDATE app.bag_labels SET status='redeemed',reserved_session_id=NULL,redeemed_session_id=%s WHERE reserved_session_id=%s",
                      (session['id'],session['id']))
            row=c.execute("UPDATE app.bag_drop_sessions SET expected_bag_count=%s,status='submitted',submitted_at=now(),updated_at=now() WHERE id=%s RETURNING *",
                          (count,session['id'])).fetchone()
            self.audit(c,'user',user_id,'bag_drop_submitted','bag_drop_session',session['id'],{'bag_count':count})
            c.execute('''INSERT INTO app.notifications(user_id,kind,resource_type,resource_id,channel,deduplication_key)
                VALUES (%s,'bag_drop_submitted','bag_drop_session',%s,'in_app',%s)
                ON CONFLICT (deduplication_key) DO NOTHING''',(user_id,session['id'],'bag_drop_submitted:'+str(session['id'])))
            return row

    def cancel_bag_drop(self, user_id, session_id):
        with self.db.connect() as c:
            session=c.execute('SELECT * FROM app.bag_drop_sessions WHERE id=%s AND user_id=%s FOR UPDATE',
                              (identifier(session_id,'session_id'),user_id)).fetchone()
            require(session is not None,'Bag drop-off not found',404,'not_found')
            if session['status']=='cancelled':return session
            require(session['status']=='scanning','Submitted bag drop-offs cannot be cancelled',409,'bag_drop_closed')
            c.execute("UPDATE app.bag_labels SET status='retired',reserved_session_id=NULL WHERE reserved_session_id=%s",
                      (session['id'],))
            row=c.execute("UPDATE app.bag_drop_sessions SET status='cancelled',updated_at=now() WHERE id=%s RETURNING *",
                          (session['id'],)).fetchone()
            self.audit(c,'user',user_id,'bag_drop_cancelled','bag_drop_session',session['id'])
            return row

    def reconcile(self,session_id):
        with self.db.connect() as c:
            s=self.session(c,session_id)
            if s['reconciliation_status'] in ('posted','no_credit','needs_review'):return s
            submission=c.execute('SELECT * FROM app.session_submissions WHERE session_id=%s',(s['id'],)).fetchone()
            require(submission and submission['status']=='validated','Session is not ready for reconciliation',409,'not_ready')
            events=c.execute('SELECT * FROM app.bottle_events WHERE session_id=%s ORDER BY sequence_no',(s['id'],)).fetchall()
            valid=(len(events)==submission['expected_attempt_count'] and all(e['status']!='pending' for e in events) and
                   [e['sequence_no'] for e in events]==list(range(1,len(events)+1)))
            if not valid:
                c.execute("UPDATE app.collection_sessions SET reconciliation_status='needs_review',last_error_code='incomplete_events' WHERE id=%s",(s['id'],))
                return
            accepted=sum(e['status']=='accepted' for e in events)
            amount=accepted*s['reward_per_bottle_cents']
            tx=None
            if amount:
                w=self.wallet(c,s['user_id'],True)
                platform=c.execute("SELECT id FROM app.ledger_accounts WHERE purpose='platform_rewards' AND currency='CAD'").fetchone()['id']
                tx=self.posting(c,'session_credit','session:'+str(s['id']),[(w['available_account_id'],amount),(platform,-amount)],session_id=s['id'])
            c.execute('''UPDATE app.collection_sessions SET reconciliation_status=%s,accepted_count=%s,rejected_count=%s,
                reward_total_cents=%s,credit_transaction_id=%s,credit_posted_at=CASE WHEN %s THEN now() ELSE NULL END,
                reconciled_at=now(),reconciliation_attempts=reconciliation_attempts+1 WHERE id=%s''',
                      ('posted' if amount else 'no_credit',accepted,len(events)-accepted,amount,tx,bool(amount),s['id']))
            c.execute("UPDATE app.work_jobs SET status='completed',completed_at=now() WHERE kind='session_reconcile' AND resource_id=%s",(s['id'],))
            c.execute("""INSERT INTO app.notifications(user_id,kind,resource_type,resource_id,channel,deduplication_key)
                VALUES (%s,'session_reconciled','collection_session',%s,'in_app',%s) ON CONFLICT (deduplication_key) DO NOTHING""",
                      (s['user_id'],s['id'],'session_credit:'+str(s['id'])))
            self.audit(c,'system',None,'session_reconciled','collection_session',s['id'],{'credit_cents':amount})

    def payout(self,user_id,body,key):
        amount=integer(body.get('amount_cents'),'amount_cents',500)
        destination=email(body.get('email'))
        normalized={'amount_cents':amount,'email':destination}
        with self.db.connect() as c:
            old=self.replay(c,'user',user_id,'payout',key,normalized)
            if old:return c.execute('SELECT * FROM app.payout_requests WHERE id=%s',(old,)).fetchone()
            w=self.wallet(c,user_id,True)
            require(w['status']=='active','Wallet is unavailable',409,'wallet_frozen')
            require(self.balances(c,w['id'])['available_cents']>=amount,'Insufficient available funds',409,'insufficient_funds')
            p=c.execute('''INSERT INTO app.payout_requests(user_id,wallet_id,destination_email,amount_cents,
                request_idempotency_key,request_hash) VALUES (%s,%s,%s,%s,%s,%s) RETURNING *''',
                        (user_id,w['id'],destination,amount,key,digest(normalized))).fetchone()
            tx=self.posting(c,'payout_reserve','reserve:'+str(p['id']),[(w['reserved_account_id'],amount),(w['available_account_id'],-amount)],payout_id=p['id'])
            p=c.execute('UPDATE app.payout_requests SET reserve_transaction_id=%s WHERE id=%s RETURNING *',(tx,p['id'])).fetchone()
            self.remember(c,'user',user_id,'payout',key,normalized,'payout_request',p['id'])
            self.audit(c,'user',user_id,'payout_requested','payout_request',p['id'])
            c.execute("""INSERT INTO app.notifications(user_id,kind,resource_type,resource_id,channel,deduplication_key)
                VALUES (%s,'payout_requested','payout_request',%s,'in_app',%s)""",(user_id,p['id'],'payout_requested:'+str(p['id'])))
            return p

    def payout_action(self,profile,payout_id,action,body,staff=False):
        with self.db.connect() as c:
            p=c.execute('SELECT * FROM app.payout_requests WHERE id=%s FOR UPDATE',(identifier(payout_id),)).fetchone()
            require(p and (staff or p['user_id']==profile['id']),'Payout not found',404,'not_found')
            if action=='claim':
                if p['status']=='processing' and p['assigned_to']==profile['id']:return p
                require(p['status']=='pending','Payout is already claimed or resolved',409,'payout_conflict')
                result=c.execute("UPDATE app.payout_requests SET status='processing',assigned_to=%s,processing_started_at=now() WHERE id=%s RETURNING *",(profile['id'],p['id'])).fetchone()
                self.audit(c,'staff',profile['id'],'payout_claimed','payout_request',p['id'])
                return result
            if action=='review':
                require(p['status'] in ('pending','processing','needs_review'),'Payout is resolved',409,'payout_conflict')
                return c.execute("UPDATE app.payout_requests SET status='needs_review',staff_note=%s WHERE id=%s RETURNING *",(text(body.get('reason'),'reason',1000),p['id'])).fetchone()
            target={'cancel':'cancelled','reject':'rejected','complete':'paid'}.get(action)
            require(target is not None,'Unknown payout action',404,'not_found')
            if p['status']==target:
                if target=='paid':require(p['payment_reference']==body.get('payment_reference'),'Payment reference differs',409,'payout_conflict')
                return p
            if action=='cancel':require(p['status']=='pending','Only pending payouts can be cancelled',409,'payout_conflict')
            elif action=='complete':require(p['status'] in ('processing','needs_review') and p['assigned_to']==profile['id'],
                                           'Claim this payout before completing it',409,'payout_conflict')
            else:
                require(p['status'] in ('pending','processing','needs_review'),'Payout is resolved',409,'payout_conflict')
                require(p['assigned_to'] in (None,profile['id']),
                        'Only the assigned operator can reject a claimed payout',409,'payout_conflict')
                require(body.get('confirmed_unpaid') is True,'Confirm that no transfer was sent before rejecting')
            w=self.wallet(c,p['user_id'],True)
            reference=text(body.get('payment_reference'),'payment_reference',200) if action=='complete' else None
            paid=timestamp(body.get('paid_at'),'paid_at') if action=='complete' else None
            if paid:require(p['requested_at']<=paid<=utcnow()+timedelta(minutes=1),'paid_at must be between request time and now')
            reason=text(body.get('reason'),'reason',1000) if action=='reject' else None
            account=self.wallet(c,p['user_id'])['available_account_id']
            if action=='complete':account=c.execute("SELECT id FROM app.ledger_accounts WHERE purpose='platform_payout_clearing'").fetchone()['id']
            tx=self.posting(c,'payout_settle' if action=='complete' else 'payout_release',
                            action+':'+str(p['id']),[(account,p['amount_cents']),(w['reserved_account_id'],-p['amount_cents'])],payout_id=p['id'])
            result=c.execute('''UPDATE app.payout_requests SET status=%s,processed_by=%s,payment_reference=%s,
                paid_at=%s,completed_at=now(),rejection_reason=%s,settle_transaction_id=%s,release_transaction_id=%s
                WHERE id=%s RETURNING *''',(target,profile['id'],reference,paid,reason,
                    tx if action=='complete' else None,tx if action!='complete' else None,p['id'])).fetchone()
            self.audit(c,'staff' if staff else 'user',profile['id'],'payout_'+target,'payout_request',p['id'])
            c.execute("""INSERT INTO app.notifications(user_id,kind,resource_type,resource_id,channel,deduplication_key)
                VALUES (%s,%s,'payout_request',%s,'in_app',%s) ON CONFLICT (deduplication_key) DO NOTHING""",
                      (p['user_id'],'payout_'+target,p['id'],'payout_'+target+':'+str(p['id'])))
            return result
