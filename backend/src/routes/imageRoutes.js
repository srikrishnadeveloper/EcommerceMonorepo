const express = require('express');
const router = express.Router();
const { getAllImages, uploadImages, deleteImage, upload } = require('../controllers/imageController');
const { protectAdmin } = require('../middleware/adminAuth');

// Route: GET /api/images
// @desc    Get list of all available images
// @access  Private/Admin
router.get('/', protectAdmin, getAllImages);

// Route: POST /api/images/upload
// @desc    Upload images to the images directory
// @access  Private/Admin
router.post('/upload', protectAdmin, (req, res, next) => {
  // Multer errors must be translated here — otherwise LIMIT_FILE_SIZE escapes
  // to the global handler as a 500 'Something went very wrong', and an admin
  // uploading one large product photo reads a server crash instead of a
  // correctable mistake (verified live 2026-12-23).
  upload.array('images', 10)(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({
        success: false,
        message: 'One of the files exceeds the 10MB size limit. Compress or resize it and try again.'
      });
    }
    if (err.code === 'LIMIT_UNEXPECTED_FILE') {
      return res.status(400).json({ success: false, message: 'Too many files or unexpected field — upload at most 10 images at once.' });
    }
    next(err);
  });
}, uploadImages);

// Route: DELETE /api/images/:filename
// @desc    Delete an image from the images directory
// @access  Private/Admin
// Using wildcard (*) to capture paths with subdirectories like "subdir/filename.png"
router.delete('/*', protectAdmin, deleteImage);

module.exports = router;
