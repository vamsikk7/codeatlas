const express = require('express');
const usersController = require('../controllers/users');

const router = express.Router();
router.get('/', usersController.listUsers);
router.get('/:id', usersController.getUser);
router.post('/', usersController.createUser);

module.exports = router;
