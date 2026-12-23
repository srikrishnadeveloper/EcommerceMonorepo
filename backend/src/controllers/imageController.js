const fs = require('fs').promises;
const path = require('path');
const multer = require('multer');
const crypto = require('crypto');
const Image = require('../models/Image');
const { detectImageMime, extensionForImageMime, isAllowedImageMime, safeImageDiskPath } = require('../utils/imageSecurity');
const sharp = require('sharp');

// @desc    Get all available images from the images directory
// @route   GET /api/images
// @access  Private (Admin) — the route is protectAdmin-guarded; uploads accept
//          attacker-controlled bytes by nature, so an open write surface here
//          would be free content-hosting for anyone.
const getAllImages = async (req, res) => {
  try {
    // Read from MongoDB Atlas
    const dbImages = await Image.find({}, 'name size contentType updatedAt');
    
    const images = dbImages.map(img => ({
      name: img.name,
      path: `/images/${img.name}`,
      size: img.size,
      modified: img.updatedAt,
      extension: path.extname(img.name).toLowerCase()
    }));
    
    // Sort images by name
    images.sort((a, b) => a.name.localeCompare(b.name));
    
    res.json({
      success: true,
      count: images.length,
      data: images
    });
  } catch (error) {
    console.error('Error reading images from database:', error);
    res.status(500).json({
      success: false,
      message: 'Error reading images from database'
    });
  }
};

// Configure multer for image uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const imagesPath = path.join(__dirname, '..', '..', '..', 'images');
    cb(null, imagesPath);
  },
  filename: (req, file, cb) => {
    // Generate an extension from the declared image type, not from attacker-
    // controlled original filenames. SVG is deliberately not accepted because
    // active SVG markup can become stored XSS when opened directly.
    const ext = extensionForImageMime(file.mimetype);
    cb(null, `${Date.now()}-${crypto.randomUUID()}${ext}`);
  }
});

// File filter to only allow image files
const fileFilter = (req, file, cb) => {
  if (isAllowedImageMime(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error('Invalid file type. Only JPEG, PNG, GIF, and WebP files are allowed.'), false);
  }
};

// Configure multer
const upload = multer({
  storage: storage,
  fileFilter: fileFilter,
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB limit
    files: 10 // Maximum 10 files at once
  }
});

// @desc    Upload images to the images directory
// @route   POST /api/images/upload
// @access  Private (Admin) — the route is protectAdmin-guarded; uploads accept
//          attacker-controlled bytes by nature, so an open write surface here
//          would be free content-hosting for anyone.
const uploadImages = async (req, res) => {
  try {
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No files uploaded'
      });
    }

    const uploadedFiles = [];
    for (const file of req.files) {
      // Read the file buffer
      const fileData = await fs.readFile(file.path);
      const detectedMime = detectImageMime(fileData);
      const declaredMime = file.mimetype === 'image/jpg' ? 'image/jpeg' : file.mimetype;
      if (!detectedMime || detectedMime !== declaredMime) {
        try { await fs.unlink(file.path); } catch (_) {}
        return res.status(400).json({
          success: false,
          message: `Invalid or mismatched image content in ${file.originalname}`
        });
      }
      
      // Compress before storage: catalog images were being stored and served
      // as full-resolution originals (24+ MiB library), dominating every page
      // load. Still images become webp q80 at max 1600px; GIFs pass through
      // untouched to preserve animation. Filename extension and content type
      // follow the actual stored encoding.
      let finalData = fileData;
      let finalMime = file.mimetype;
      let finalName = file.filename;
      if (detectedMime !== 'image/gif') {
        try {
          const pipeline = sharp(fileData, { failOn: 'none' }).rotate().resize({ width: 1600, withoutEnlargement: true });
          const compressed = await pipeline.webp({ quality: 80 }).toBuffer();
          if (compressed.length < fileData.length) {
            finalData = compressed;
            finalMime = 'image/webp';
            finalName = file.filename.replace(/\.[^.]+$/, '') + '.webp';
          }
        } catch (compressError) {
          // Compression is an optimization, never a reason to reject a valid upload.
          console.error('Image compression failed, storing original:', compressError.message);
        }
      }

      // Save/Upsert to MongoDB Atlas
      await Image.findOneAndUpdate(
        { name: finalName },
        {
          name: finalName,
          data: finalData,
          contentType: finalMime,
          size: finalData.length
        },
        { upsert: true, new: true }
      );

      // Clean up the temporary file from local disk to keep local storage clean
      try {
        await fs.unlink(file.path);
      } catch (err) {
        console.error('Error deleting temp upload file:', err.message);
      }

      uploadedFiles.push({
        name: finalName,
        originalName: file.originalname,
        path: `/images/${finalName}`,
        size: finalData.length,
        mimetype: finalMime
      });
    }

    res.json({
      success: true,
      message: `Successfully uploaded ${uploadedFiles.length} file(s) to Atlas`,
      data: uploadedFiles,
      count: uploadedFiles.length
    });
  } catch (error) {
    console.error('Error uploading images:', error);
    res.status(500).json({
      success: false,
      message: 'Error uploading images'
    });
  }
};

// @desc    Delete an image from the images directory
// @route   DELETE /api/images/*
// @access  Private (Admin) — the route is protectAdmin-guarded; uploads accept
//          attacker-controlled bytes by nature, so an open write surface here
//          would be free content-hosting for anyone.
const deleteImage = async (req, res) => {
  try {
    const filename = req.params[0] || req.params.filename;
    if (!filename) {
      return res.status(400).json({
        success: false,
        message: 'Filename is required'
      });
    }
    
    const decodedFilename = decodeURIComponent(filename);

    // Orphan protection: products reference images by bare filename. Deleting
    // a referenced image leaves live products rendering a broken frame — and
    // because responses cache immutably for 30 days, even fixing the reference
    // afterwards can't reach browsers that already cached it (verified live
    // 2026-12-23). Refuse with usage detail unless the caller explicitly
    // forces, so the admin makes an informed decision instead of a blind one.
    const force = req.query.force === 'true';
    const Product = require('../models/Product');
    const referencing = await Product.find({
      $or: [
        { images: decodedFilename },
        { images: `/api/images/${decodedFilename}` },
        { 'colors.images': decodedFilename },
        { 'colors.images': `/api/images/${decodedFilename}` },
      ],
    }).select('name').limit(10).lean();
    if (referencing.length > 0 && !force) {
      return res.status(409).json({
        success: false,
        inUse: true,
        usedBy: referencing.map((p) => p.name),
        message: `This image is used by ${referencing.length} product${referencing.length === 1 ? '' : 's'} (${referencing.map((p) => p.name).slice(0, 3).join(', ')}${referencing.length > 3 ? ', …' : ''}). Deleting it leaves broken image frames on live products. Remove it from those products first, or delete anyway.`
      });
    }

    // Delete from MongoDB Atlas
    const result = await Image.deleteOne({ name: decodedFilename });

    // Also delete from local disk if it exists
    const imagesPath = path.join(__dirname, '..', '..', '..', 'images');
    const filePath = safeImageDiskPath(imagesPath, decodedFilename);
    if (filePath) {
      try {
        await fs.unlink(filePath);
      } catch (_) {}
    }

    if (result.deletedCount === 0) {
      return res.status(404).json({
        success: false,
        message: 'Image not found in database'
      });
    }

    res.json({
      success: true,
      message: 'Image deleted successfully'
    });
  } catch (error) {
    console.error('Error deleting image:', error);
    res.status(500).json({
      success: false,
      message: 'Error deleting image'
    });
  }
};

module.exports = {
  getAllImages,
  uploadImages,
  deleteImage,
  upload
};
