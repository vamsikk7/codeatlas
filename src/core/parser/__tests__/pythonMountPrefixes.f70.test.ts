/**
 * F70 (2027-01-02): FastAPI routers mounted in another file (`app.include_router(api_router,
 * prefix=settings.API_V1_STR)`) got no mount prefix: full-stack-fastapi-template's routes were listed as `/items`
 * instead of `/api/v1/items`. Only a router's own `APIRouter(prefix=…)` was applied.
 */
import { describe, it, expect } from 'vitest';
import { detectFrameworkApis } from '../frameworkDetector';
import { applyPythonMountPrefixes } from '../pythonMountPrefixes';
import type { ApiRecord } from '../../graph/graphTypes';

function index(files: Record<string, string>): Record<string, ApiRecord> {
    const out: Record<string, ApiRecord> = {};
    for (const [p, code] of Object.entries(files)) for (const a of detectFrameworkApis(code, p, 'python')) out[a.apiId] = a;
    return out;
}
const routesOf = (idx: Record<string, ApiRecord>) => Object.values(idx).map((a) => `${a.method} ${a.route}`).sort();

const TEMPLATE: Record<string, string> = {
    'backend/app/core/config.py': `
from pydantic_settings import BaseSettings

class Settings(BaseSettings):
    API_V1_STR: str = "/api/v1"
    PROJECT_NAME: str = "app"

settings = Settings()
`,
    'backend/app/main.py': `
from fastapi import FastAPI
from app.api.main import api_router
from app.core.config import settings

app = FastAPI(title=settings.PROJECT_NAME)

app.include_router(api_router, prefix=settings.API_V1_STR)
`,
    'backend/app/api/main.py': `
from fastapi import APIRouter

from app.api.routes import items, login, private
from app.core.config import settings

api_router = APIRouter()
api_router.include_router(login.router)
api_router.include_router(items.router)

if settings.ENVIRONMENT == "local":
    api_router.include_router(private.router)
`,
    'backend/app/api/routes/items.py': `
from fastapi import APIRouter

router = APIRouter(prefix="/items", tags=["items"])

@router.get("/")
def read_items():
    return []

@router.get("/{id}")
def read_item(id: str):
    return {}
`,
    'backend/app/api/routes/login.py': `
from fastapi import APIRouter

router = APIRouter(tags=["login"])

@router.post("/login/access-token")
def login_access_token():
    return {}
`,
    'backend/app/api/routes/private.py': `
from fastapi import APIRouter

router = APIRouter(tags=["private"], prefix="/private")

@router.post("/users/")
def create_user():
    return {}
`,
};

describe('FastAPI mount prefixes across files (F70)', () => {
    it('adds the prefix a router is mounted under, through an aggregating router and a settings constant', () => {
        const before = index(TEMPLATE);
        expect(routesOf(before)).toContain('GET /items');
        const after = applyPythonMountPrefixes(before, new Map(Object.entries(TEMPLATE)));
        expect(routesOf(after)).toEqual([
            'GET /api/v1/items',
            'GET /api/v1/items/{id}',
            'POST /api/v1/login/access-token',
            'POST /api/v1/private/users/',
        ]);
        const item = Object.values(after).find((a) => a.route === '/api/v1/items')!;
        expect(item.rawRoute).toBe('/items');
        expect(item.apiId).toContain('/api/v1/items');
    });

    it('is idempotent', () => {
        const files = new Map(Object.entries(TEMPLATE));
        const once = applyPythonMountPrefixes(index(TEMPLATE), files);
        expect(routesOf(applyPythonMountPrefixes(once, files))).toEqual(routesOf(once));
    });

    it('follows an edit of the mount prefix itself (recomputed from the declared route)', () => {
        const files = new Map(Object.entries(TEMPLATE));
        const once = applyPythonMountPrefixes(index(TEMPLATE), files);
        files.set('backend/app/main.py', TEMPLATE['backend/app/main.py'].replace('prefix=settings.API_V1_STR', 'prefix="/api/v2"'));
        expect(routesOf(applyPythonMountPrefixes(once, files))).toContain('GET /api/v2/items');
        files.set('backend/app/main.py', TEMPLATE['backend/app/main.py'].replace('app.include_router(api_router, prefix=settings.API_V1_STR)', ''));
        expect(routesOf(applyPythonMountPrefixes(once, files))).toContain('GET /items');
    });

    it('ignores a commented-out include_router', () => {
        const files = new Map(Object.entries(TEMPLATE));
        files.set('backend/app/main.py', TEMPLATE['backend/app/main.py'].replace('app.include_router(api_router', '# app.include_router(api_router'));
        expect(routesOf(applyPythonMountPrefixes(index(TEMPLATE), files))).toContain('GET /items');
    });

    it('handles a literal prefix and a relative import', () => {
        const files = {
            'svc/main.py': `
from fastapi import FastAPI
from .routers import users

app = FastAPI()
app.include_router(users.router, prefix="/api")
`,
            'svc/routers/users.py': `
from fastapi import APIRouter
router = APIRouter()

@router.get("/users")
async def list_users():
    return []
`,
        };
        expect(routesOf(applyPythonMountPrefixes(index(files), new Map(Object.entries(files))))).toEqual(['GET /api/users']);
    });

    it('leaves routes alone when the prefix cannot be read', () => {
        const files = {
            'svc/main.py': `
from fastapi import FastAPI
from svc.routers import users

app = FastAPI()
app.include_router(users.router, prefix=get_prefix())
`,
            'svc/routers/users.py': `
from fastapi import APIRouter
router = APIRouter()

@router.get("/users")
async def list_users():
    return []
`,
        };
        expect(routesOf(applyPythonMountPrefixes(index(files), new Map(Object.entries(files))))).toEqual(['GET /users']);
    });
});
