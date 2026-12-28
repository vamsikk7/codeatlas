function formatName(user) {
  return [user.firstName, user.lastName].filter(Boolean).join(' ');
}

module.exports = { formatName };
