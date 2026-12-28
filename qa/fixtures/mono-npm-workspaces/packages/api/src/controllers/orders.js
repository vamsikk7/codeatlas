const orders = [];

function listOrders(req, res) {
  res.json(orders);
}

function cancelOrder(req, res) {
  const index = orders.findIndex((o) => o.id === req.params.id);
  if (index === -1) return res.status(404).end();
  orders.splice(index, 1);
  return res.status(204).end();
}

module.exports = { listOrders, cancelOrder };
