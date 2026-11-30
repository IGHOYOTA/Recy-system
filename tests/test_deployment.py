import io
import json
import os
import unittest
from unittest.mock import patch, MagicMock

from recy.backend import get_database
from recy.wsgi import application


class WSGITests(unittest.TestCase):
    def request(self, path, token='', method='GET'):
        response = []
        body = b''.join(application(
            {'PATH_INFO': path, 'REQUEST_METHOD': method, 'HTTP_AUTHORIZATION': token,
             'wsgi.input': io.BytesIO(), 'CONTENT_LENGTH': '0'},
            lambda status, headers: response.append(status)))
        return int(response[0].split()[0]), json.loads(body)

    def test_health_and_database_readiness_do_not_depend_on_registry_publication(self):
        self.assertEqual(self.request('/health'), (200, {'status': 'ok'}))
        database = MagicMock()
        with patch('recy.wsgi.get_database', return_value=database):
            self.assertEqual(self.request('/ready'), (200, {'ready': True}))
            database.connect.assert_called_once()

    def test_registry_and_machine_routes_are_retired(self):
        self.assertEqual(self.request('/api/v1/upcs/1234')[0], 404)
        self.assertEqual(self.request('/api/v1/schema')[0], 404)
        self.assertEqual(self.request('/api/v1/machines/heartbeat', method='POST')[0], 404)

    def test_openapi_exposes_bag_processing_without_machine_auth(self):
        code, spec = self.request('/api/v1/openapi.json')
        self.assertEqual(code, 200)
        self.assertIn('/admin/bag-drops/{session_id}/processing', spec['paths'])
        self.assertIn('/bag-drops/{session_id}/bags', spec['paths'])
        self.assertEqual(set(spec['paths']['/collection-sessions']), {'get'})
        self.assertNotIn('machineKey', spec['components']['securitySchemes'])

    def test_self_hosted_qr_scanner_bundle_is_served_with_csp(self):
        response = []
        body = b''.join(application(
            {'PATH_INFO': '/assets/scanner-lib.js', 'REQUEST_METHOD': 'GET'},
            lambda status, headers: response.append((status, dict(headers)))))
        status, headers = response[0]
        self.assertTrue(status.startswith('200'))
        self.assertIn('text/javascript', headers['Content-Type'])
        self.assertIn("script-src 'self'", headers['Content-Security-Policy'])
        self.assertGreater(len(body), 200_000)

    @patch.dict(os.environ, {'DATABASE_URL': ''})
    def test_hosted_backend_never_falls_back_to_sqlite(self):
        with self.assertRaisesRegex(RuntimeError, 'DATABASE_URL'):
            get_database()

    def test_invalid_database_url_does_not_expose_credentials(self):
        from recy.postgres import PostgresDatabase
        sensitive = 'sensitive-test-value'
        for value in ('DATABASE_URL=postgresql://user:' + sensitive + '@host/db',
                      'postgresql://user:' + sensitive + '@host:invalid/db'):
            with self.assertRaises(ValueError) as caught:
                PostgresDatabase(value)
            self.assertNotIn(sensitive, str(caught.exception))
