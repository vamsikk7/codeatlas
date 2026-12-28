const express = require('express');
const { listOrders, cancelOrder } = require('../controllers/orders');

const router = express.Router();
router.get('/', listOrders);
router.delete('/:id', cancelOrder);

module.exports = router;
