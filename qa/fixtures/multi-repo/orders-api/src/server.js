const express = require('express');
const app = express();
app.use(express.json());

app.get('/orders', function listOrders(req, res) { res.json([]); });
app.post('/orders', function createOrder(req, res) { res.status(201).json(req.body); });
app.get('/orders/:id', function getOrder(req, res) { res.json({ id: req.params.id }); });

app.listen(3000);
