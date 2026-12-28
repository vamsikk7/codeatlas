const { formatName } = require('@mono/shared');

const users = new Map();

function listUsers(req, res) {
  res.json([...users.values()].map((u) => ({ ...u, name: formatName(u) })));
}

function getUser(req, res) {
  const user = users.get(req.params.id);
  if (!user) return res.status(404).end();
  return res.json({ ...user, name: formatName(user) });
}

function createUser(req, res) {
  const id = String(users.size + 1);
  users.set(id, { id, ...req.body });
  res.status(201).json({ id });
}

module.exports = { listUsers, getUser, createUser };
