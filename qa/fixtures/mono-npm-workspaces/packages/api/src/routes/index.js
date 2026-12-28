const express = require('express');
const userRoutes = require('./users');
const orderRoutes = require('./orders');

const router = express.Router();
router.use('/users', userRoutes);
router.use('/orders', orderRoutes);

module.exports = router;
