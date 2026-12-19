const express = require('express');
const { body } = require('express-validator');
const { validationResult } = require('express-validator');
const { createSupportTicket } = require('../controllers/support-ticket.controller');

const router = express.Router();

router.post(
  '/',
  [
    body('name').trim().notEmpty().withMessage('Name is required'),
    body('phone').trim().notEmpty().withMessage('Phone is required'),
    body('category').trim().notEmpty().withMessage('Category is required'),
    body('message').trim().notEmpty().withMessage('Message is required'),
    body('email').optional({ checkFalsy: true }).isEmail().withMessage('Valid email is required')
  ],
  (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        code: 'VALIDATION_FAILED',
        message: errors.array()[0]?.msg || 'Validation failed',
        errors: errors.array()
      });
    }
    return next();
  },
  createSupportTicket
);

module.exports = router;
