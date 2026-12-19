const jwt = require('jsonwebtoken');
const WholesalerDetails = require('../models/WholesalerDetails');

const ONBOARDING_PURPOSE = 'wholesaler_onboarding';
const ONBOARDING_TOKEN_EXPIRES = process.env.WHOLESALER_ONBOARDING_TOKEN_EXPIRES || '30d';

function normalizePhone(v) {
  return String(v || '').replace(/\D/g, '').slice(-10);
}

function getOnboardingSecret() {
  const secret = String(process.env.JWT_SECRET || '').trim();
  if (!secret) {
    throw new Error('JWT_SECRET must be set');
  }
  return secret;
}

function signWholesalerOnboardingToken(doc) {
  return jwt.sign(
    {
      purpose: ONBOARDING_PURPOSE,
      requestId: String(doc._id),
      mobileNumber: String(doc.mobileNumber)
    },
    getOnboardingSecret(),
    { expiresIn: ONBOARDING_TOKEN_EXPIRES }
  );
}

function extractOnboardingToken(req) {
  const authHeader = String(req.headers.authorization || '');
  if (authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return bearer;
  }
  return String(
    req.body?.onboardingToken ||
      req.query?.onboardingToken ||
      req.headers['x-wholesaler-onboarding-token'] ||
      ''
  ).trim();
}

async function requireWholesalerOnboardingToken(req, res, next) {
  try {
    const token = extractOnboardingToken(req);
    if (!token) {
      return res.status(401).json({
        success: false,
        code: 'ONBOARDING_TOKEN_REQUIRED',
        message: 'Onboarding token is required. Resume onboarding with OTP if you lost the token.'
      });
    }

    let decoded;
    try {
      decoded = jwt.verify(token, getOnboardingSecret());
    } catch {
      return res.status(401).json({
        success: false,
        code: 'ONBOARDING_TOKEN_INVALID',
        message: 'Onboarding token is invalid or expired'
      });
    }

    if (decoded.purpose !== ONBOARDING_PURPOSE || !decoded.requestId || !decoded.mobileNumber) {
      return res.status(401).json({
        success: false,
        code: 'ONBOARDING_TOKEN_INVALID',
        message: 'Onboarding token is invalid'
      });
    }

    const requestedMobile = normalizePhone(req.body?.mobileNumber || req.query?.mobileNumber);
    if (requestedMobile && requestedMobile !== decoded.mobileNumber) {
      return res.status(403).json({
        success: false,
        code: 'ONBOARDING_MOBILE_MISMATCH',
        message: 'Onboarding token does not match this mobile number'
      });
    }

    const doc = await WholesalerDetails.findById(decoded.requestId);
    if (!doc || String(doc.mobileNumber) !== String(decoded.mobileNumber)) {
      return res.status(401).json({
        success: false,
        code: 'ONBOARDING_REQUEST_NOT_FOUND',
        message: 'Wholesaler onboarding request was not found'
      });
    }

    req.wholesalerOnboarding = doc;
    req.body = req.body || {};
    req.query = req.query || {};
    req.body.mobileNumber = doc.mobileNumber;
    if (req.query.mobileNumber) req.query.mobileNumber = doc.mobileNumber;
    return next();
  } catch (error) {
    return res.status(500).json({
      success: false,
      code: 'ONBOARDING_TOKEN_CHECK_FAILED',
      message: 'Could not verify onboarding token'
    });
  }
}

module.exports = {
  ONBOARDING_PURPOSE,
  signWholesalerOnboardingToken,
  requireWholesalerOnboardingToken,
  extractOnboardingToken
};
