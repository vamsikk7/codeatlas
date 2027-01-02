/**
 * F63 (2027-01-02): sequence diagrams through barrel modules and receiver-qualified calls.
 *
 * js-express controllers load their services through a barrel
 * (`const { authService, tokenService } = require('../services')`, where services/index.js is
 * `module.exports.authService = require('./auth.service')`). The sequence builder stopped at the barrel: one
 * participant named `services`, anchored to the route file, and no call below it. Calls were also matched by bare
 * name across every traversed file, so `userService.createUser(...)` in user.controller's own `createUser` was drawn
 * as the controller calling itself.
 */
import { describe, it, expect } from 'vitest';
import * as path from 'path';
import { buildSequenceGraph } from '../sequenceGraphBuilder';

const CJS: Record<string, string> = {
    'src/routes/v1/auth.route.js': `
const express = require('express');
const validate = require('../../middlewares/validate');
const authController = require('../../controllers/auth.controller');
const router = express.Router();
router.post('/login', validate(loginSchema), authController.login);
router.post('/refresh-tokens', authController.refreshTokens);
module.exports = router;
`,
    'src/routes/v1/user.route.js': `
const express = require('express');
const userController = require('../../controllers/user.controller');
const router = express.Router();
router.route('/').post(userController.createUser);
module.exports = router;
`,
    'src/middlewares/validate.js': `
const validate = (schema) => (req, res, next) => next();
module.exports = validate;
`,
    'src/utils/catchAsync.js': `
const catchAsync = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
module.exports = catchAsync;
`,
    'src/controllers/auth.controller.js': `
const catchAsync = require('../utils/catchAsync');
const { authService, userService, tokenService } = require('../services');

const login = catchAsync(async (req, res) => {
  const { email, password } = req.body;
  const user = await authService.loginUserWithEmailAndPassword(email, password);
  const tokens = await tokenService.generateAuthTokens(user);
  res.send({ user, tokens });
});

const refreshTokens = catchAsync(async (req, res) => {
  const tokens = await authService.refreshAuth(req.body.refreshToken);
  res.send({ ...tokens });
});

module.exports = { login, refreshTokens };
`,
    'src/controllers/user.controller.js': `
const catchAsync = require('../utils/catchAsync');
const { userService } = require('../services');

const createUser = catchAsync(async (req, res) => {
  const user = await userService.createUser(req.body);
  res.status(201).send(user);
});

module.exports = { createUser };
`,
    'src/services/index.js': `
module.exports.authService = require('./auth.service');
module.exports.tokenService = require('./token.service');
module.exports.userService = require('./user.service');
`,
    'src/services/auth.service.js': `
const tokenService = require('./token.service');
const userService = require('./user.service');

const loginUserWithEmailAndPassword = async (email, password) => {
  const user = await userService.getUserByEmail(email);
  if (!user) throw new Error('Incorrect email or password');
  return user;
};

const refreshAuth = async (refreshToken) => {
  const doc = await tokenService.verifyToken(refreshToken);
  const user = await userService.getUserById(doc.user);
  return tokenService.generateAuthTokens(user);
};

module.exports = { loginUserWithEmailAndPassword, refreshAuth };
`,
    'src/services/token.service.js': `
const generateToken = (userId) => userId + '.token';
const verifyToken = async (token) => ({ user: token });
const generateAuthTokens = async (user) => {
  const access = generateToken(user.id);
  return { access };
};
module.exports = { generateToken, verifyToken, generateAuthTokens };
`,
    'src/models/user.model.js': `
const User = { create: async (b) => b, findById: async (id) => ({ id }), findOne: async (q) => q };
module.exports = User;
`,
    'src/services/user.service.js': `
const User = require('../models/user.model');
const createUser = async (userBody) => User.create(userBody);
const getUserById = async (id) => User.findById(id);
const getUserByEmail = async (email) => User.findOne({ email });
module.exports = { createUser, getUserById, getUserByEmail };
`,
};

const DIRECT: Record<string, string> = {
    'src/routes/user.route.js': `
const express = require('express');
const userController = require('../controllers/user.controller');
const router = express.Router();
router.post('/', userController.createUser);
module.exports = router;
`,
    'src/controllers/user.controller.js': `
const userService = require('../services/user.service');
const createUser = async (req, res) => {
  const user = await userService.createUser(req.body);
  res.status(201).send(user);
};
module.exports = { createUser };
`,
    'src/services/user.service.js': `
const createUser = async (body) => ({ id: 1, ...body });
module.exports = { createUser };
`,
};

const ESM: Record<string, string> = {
    'src/routes/auth.route.ts': `
import { Router } from 'express';
import * as authController from '../controllers/auth.controller';
const router = Router();
router.post('/login', authController.login);
export default router;
`,
    'src/controllers/auth.controller.ts': `
import { authService } from '../services';
export async function login(req, res) {
  const user = await authService.loginUser(req.body.email);
  res.json(user);
}
`,
    'src/services/index.ts': `
export * as authService from './auth.service';
`,
    'src/services/auth.service.ts': `
export async function findUser(email) { return { email }; }
export async function loginUser(email) {
  return findUser(email);
}
`,
};

const PKG: Record<string, string> = {
    'pages/index.js': `
import { fetchQuery } from 'react-relay';
import { initEnvironment } from '../lib/relay';
export async function getStaticProps() {
  const environment = initEnvironment();
  const queryProps = await fetchQuery(environment, query);
  return { props: queryProps };
}
`,
    'lib/relay.js': `
function fetchQuery(operation, variables) {
  return fetch('/graphql', { method: 'POST' });
}
export function initEnvironment() {
  return { network: fetchQuery };
}
`,
};

function resolverFor(files: Record<string, string>) {
    return (importPath: string, currentFilePath: string) => {
        if (!importPath.startsWith('.')) return undefined;
        const base = path.posix.normalize(path.posix.join(path.posix.dirname(currentFilePath), importPath));
        for (const c of [base, `${base}.js`, `${base}.ts`, `${base}/index.js`, `${base}/index.ts`]) {
            if (files[c] != null) return { filePath: c, code: files[c] };
        }
        return undefined;
    };
}

function seq(files: Record<string, string>, entryFile: string, handler: string, withDiff = false) {
    const r = resolverFor(files);
    const g = buildSequenceGraph(files[entryFile], entryFile, withDiff ? files[entryFile] : undefined, r, withDiff ? r : undefined, handler);
    const byId = new Map(g.nodes.map((n: any) => [n.id, n]));
    const participants = g.nodes.filter((n: any) => n.type === 'participant');
    const messages = g.edges
        .filter((e: any) => e.edgeType === 'message')
        .map((e: any) => ({ from: (byId.get(e.source) as any)?.label, to: (byId.get(e.target) as any)?.label, label: String(e.label ?? '') }));
    return { participants, labels: participants.map((p: any) => p.label), messages };
}

describe('sequence diagrams through barrels (F63)', () => {
    it('a CJS barrel resolves to the service files, each anchored to its own file', () => {
        const s = seq(CJS, 'src/routes/v1/auth.route.js', 'login');
        expect(s.labels).toContain('auth.service.js');
        expect(s.labels).toContain('token.service.js');
        expect(s.labels).not.toContain('services');
        const auth = s.participants.find((p: any) => p.label === 'auth.service.js') as any;
        expect(auth.anchor?.filePath).toBe('src/services/auth.service.js');
        expect(s.messages).toContainEqual(expect.objectContaining({ from: 'auth.controller.js', to: 'auth.service.js', label: expect.stringContaining('loginUserWithEmailAndPassword') }));
        expect(s.messages).toContainEqual(expect.objectContaining({ from: 'auth.controller.js', to: 'token.service.js', label: expect.stringContaining('generateAuthTokens') }));
    });

    it('goes one level further: the service calls the next service', () => {
        const s = seq(CJS, 'src/routes/v1/auth.route.js', 'login');
        expect(s.messages).toContainEqual(expect.objectContaining({ from: 'auth.service.js', to: 'user.service.js', label: expect.stringContaining('getUserByEmail') }));
    });

    it("an import a service makes is anchored to the module it resolves to from that service, not to the route file", () => {
        const s = seq(CJS, 'src/routes/v1/auth.route.js', 'login');
        const model = s.participants.find((p: any) => p.label === 'user.model') as any;
        expect(model).toBeDefined();
        expect(model.anchor?.filePath).toBe('src/models/user.model.js');
        expect(model.anchor?.fallback).toBeUndefined();
    });

    it('a call through a receiver goes to that module, not to a same-named function elsewhere', () => {
        const s = seq(CJS, 'src/routes/v1/user.route.js', 'createUser');
        expect(s.messages).toContainEqual(expect.objectContaining({ from: 'user.controller.js', to: 'user.service.js', label: expect.stringContaining('createUser') }));
        const self = s.messages.filter((m) => m.from === 'user.controller.js' && m.to === 'user.controller.js' && /userService\.createUser/.test(m.label));
        expect(self).toEqual([]);
    });

    it('without a barrel too: the entry stays the controller and the call goes to the service', () => {
        const s = seq(DIRECT, 'src/routes/user.route.js', 'createUser');
        expect(s.messages).toContainEqual(expect.objectContaining({ from: 'user.route.js', to: 'user.controller.js', label: 'createUser()' }));
        expect(s.messages).toContainEqual(expect.objectContaining({ from: 'user.controller.js', to: 'user.service.js', label: expect.stringContaining('userService.createUser') }));
        expect(s.messages.filter((m) => m.from === m.to && /userService\.createUser/.test(m.label))).toEqual([]);
    });

    it('an ESM `export * as ns` barrel resolves the same way', () => {
        const s = seq(ESM, 'src/routes/auth.route.ts', 'login');
        expect(s.labels).toContain('auth.service.ts');
        expect(s.labels).not.toContain('services');
        expect(s.messages).toContainEqual(expect.objectContaining({ from: 'auth.controller.ts', to: 'auth.service.ts', label: expect.stringContaining('loginUser') }));
    });

    it('a call to an npm package stays on the package, not on a same-named local function', () => {
        const s = seq(PKG, 'pages/index.js', 'getStaticProps');
        const wrong = s.messages.filter((m) => m.to === 'relay.js' && /fetchQuery\(environment/.test(m.label));
        expect(wrong).toEqual([]);
        expect(s.messages).toContainEqual(expect.objectContaining({ from: 'index.js', label: expect.stringContaining('fetchQuery(environment') }));
        const call = s.messages.find((m) => /fetchQuery\(environment/.test(m.label))!;
        expect(call.to).toMatch(/relay/i);
        expect(call.to).not.toBe('relay.js');
    });

    it('the diff build (baseline given) draws the same participants', () => {
        const plain = seq(CJS, 'src/routes/v1/auth.route.js', 'login');
        const diffed = seq(CJS, 'src/routes/v1/auth.route.js', 'login', true);
        expect([...diffed.labels].sort()).toEqual([...plain.labels].sort());
        expect(diffed.labels).toContain('auth.service.js');
    });
});

describe('route delegation is drawn once (F62)', () => {
    it('the controller is reached from the route file, not a second time from the client', () => {
        const s = seq(CJS, 'src/routes/v1/auth.route.js', 'login');
        const intoController = s.messages.filter((m) => m.to === 'auth.controller.js' && /^login\(\)/.test(m.label));
        expect(intoController).toEqual([expect.objectContaining({ from: 'auth.route.js' })]);
        expect(s.messages.filter((m) => m.from === 'API Client' && m.to === 'auth.controller.js')).toEqual([]);
        // the client still starts the request
        expect(s.messages[0].from).toBe('API Client');
    });

    it('the same holds for an inline route handler chain', () => {
        const s = seq(CJS, 'src/routes/v1/user.route.js', 'createUser');
        expect(s.messages.filter((m) => m.from === 'API Client' && m.to === 'user.controller.js')).toEqual([]);
        expect(s.messages).toContainEqual(expect.objectContaining({ from: 'user.route.js', to: 'user.controller.js', label: 'createUser()' }));
    });
});
