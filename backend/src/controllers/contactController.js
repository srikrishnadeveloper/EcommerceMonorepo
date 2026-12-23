const ContactInquiry = require('../models/ContactInquiry');
const { isValidEmail } = require('../utils/inputValidation');
const mongoose = require('mongoose');
const { notifyOwner } = require('../utils/ownerNotify');
const { escapeHtml } = require('../utils/htmlEscape');

// Fire-and-forget owner alert — a customer writing in must not depend on
// someone polling the admin panel for the message to be seen.
const notifyOwnerOfInquiry = (inquiry) => {
  const preview = inquiry.message.length > 500 ? `${inquiry.message.slice(0, 500)}…` : inquiry.message;
  notifyOwner({
    subject: `Contact form: message from ${inquiry.name}`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2 style="color: #333;">New contact inquiry</h2>
        <p style="color: #666; font-size: 14px;">
          <strong>${escapeHtml(inquiry.name)}</strong> &middot; ${escapeHtml(inquiry.email)} &middot; ${escapeHtml(inquiry.phone)}
          &middot; ${new Date(inquiry.createdAt || Date.now()).toLocaleString('en-IN')}
        </p>
        <div style="background: #f8f8f8; border-radius: 8px; padding: 14px 16px; margin: 16px 0; font-size: 14px; color: #333; white-space: pre-wrap;">${escapeHtml(preview)}</div>
        <p style="color: #888; font-size: 13px;">Reply directly to the customer at ${escapeHtml(inquiry.email)}, or manage this inquiry in the admin panel.</p>
      </div>
    `,
    message: `Contact inquiry from ${inquiry.name}`
  });
};

const validInquiryId = (id) => mongoose.Types.ObjectId.isValid(id);
const invalidInquiryId = (res) => res.status(400).json({ success: false, message: 'Invalid inquiry ID' });

// @desc    Submit a contact inquiry (public)
// @route   POST /api/contact
// @access  Public
exports.submitInquiry = async (req, res) => {
  try {
    const { name, email, phone, message } = req.body;

    // Validate required fields and bounded lengths before writing to MongoDB.
    // Type-validate before coercion: String({}) is the literal garbage
    // '[object Object]' — without the type check a malformed client writes
    // that garbage into the owner-facing inquiries surface (proven 2026-12-24).
    if (!name || !email || !phone || !message) {
      return res.status(400).json({
        success: false,
        message: 'Please provide name, email, phone number, and message'
      });
    }
    if (typeof name !== 'string' || typeof email !== 'string' || typeof phone !== 'string' || typeof message !== 'string') {
      return res.status(400).json({
        success: false,
        message: 'Please provide name, email, phone number, and message'
      });
    }
    const cleanName = String(name).trim();
    const cleanEmail = String(email).trim().toLowerCase();
    const cleanPhone = String(phone).trim();
    const cleanMessage = String(message).trim();
    if (cleanName.length > 120 || cleanEmail.length > 254 || cleanPhone.length > 40 || cleanMessage.length > 5000) {
      return res.status(400).json({ success: false, message: 'One or more fields are too long' });
    }
    if (!isValidEmail(cleanEmail)) {
      return res.status(400).json({ success: false, message: 'Please provide a valid email address' });
    }

    // Create inquiry
    const inquiry = await ContactInquiry.create({
      name: cleanName,
      email: cleanEmail,
      phone: cleanPhone,
      message: cleanMessage
    });

    notifyOwnerOfInquiry(inquiry);

    // Acknowledge the customer — a submitted form that answers silence reads
    // as broken even when it worked. Fire-and-forget: the inquiry is already
    // stored and the owner notified, so email trouble must never fail this.
    try {
      const { sendEmail } = require('../utils/email');
      const firstName = escapeHtml(cleanName.split(' ')[0] || 'there');
      sendEmail({
        email: cleanEmail,
        subject: 'We received your message — NutriNuts',
        html: `<div style="max-width: 560px; margin: 0 auto; font-family: 'Segoe UI', Tahoma, sans-serif;">
          <div style="background: #1a1a1a; padding: 18px 24px;"><span style="color: #fff; font-size: 17px; font-weight: 600;">NutriNuts</span></div>
          <div style="padding: 24px;">
            <p style="font-size: 15px; color: #222;">Hi ${firstName},</p>
            <p style="font-size: 14px; color: #444; line-height: 1.6;">Thanks for reaching out — your message is with us and we typically reply within one business day.</p>
            <p style="font-size: 13px; color: #777; line-height: 1.6;">Your message:<br/><em style="color: #555;">${escapeHtml(cleanMessage.slice(0, 280))}${cleanMessage.length > 280 ? '…' : ''}</em></p>
          </div>
        </div>`,
      }).catch(() => {});
    } catch (_) {}

    res.status(201).json({
      success: true,
      message: 'Thank you for your message! We will get back to you soon.',
      data: {
        id: inquiry._id,
        name: inquiry.name,
        email: inquiry.email
      }
    });
  } catch (error) {
    console.error('Contact inquiry error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to submit inquiry. Please try again.'
    });
  }
};

// @desc    Get all contact inquiries (admin)
// @route   GET /api/contact
// @access  Admin
exports.getAllInquiries = async (req, res) => {
  try {
    const { status, page = 1, limit = 20 } = req.query;
    
    const query = {};
    if (status && status !== 'all') {
      query.status = status;
    }

    const inquiries = await ContactInquiry.find(query)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(parseInt(limit));

    const total = await ContactInquiry.countDocuments(query);

    // Count by status
    const statusCounts = await ContactInquiry.aggregate([
      { $group: { _id: '$status', count: { $sum: 1 } } }
    ]);

    const counts = {
      new: 0,
      read: 0,
      replied: 0,
      archived: 0,
      total: total
    };
    statusCounts.forEach(s => {
      counts[s._id] = s.count;
    });

    res.status(200).json({
      success: true,
      data: inquiries,
      counts,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / limit)
      }
    });
  } catch (error) {
    console.error('Get inquiries error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch inquiries'
    });
  }
};

// @desc    Get single inquiry (admin)
// @route   GET /api/contact/:id
// @access  Admin
exports.getInquiry = async (req, res) => {
  try {
    if (!validInquiryId(req.params.id)) return invalidInquiryId(res);
    const inquiry = await ContactInquiry.findById(req.params.id);

    if (!inquiry) {
      return res.status(404).json({
        success: false,
        message: 'Inquiry not found'
      });
    }

    res.status(200).json({
      success: true,
      data: inquiry
    });
  } catch (error) {
    console.error('Get inquiry error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch inquiry'
    });
  }
};

// @desc    Update inquiry status (admin)
// @route   PATCH /api/contact/:id
// @access  Admin
exports.updateInquiry = async (req, res) => {
  try {
    if (!validInquiryId(req.params.id)) return invalidInquiryId(res);
    const { status, adminNotes } = req.body;
    
    const updateData = {};
    if (status) updateData.status = status;
    if (adminNotes !== undefined) updateData.adminNotes = adminNotes;
    if (status === 'replied') updateData.repliedAt = new Date();

    const inquiry = await ContactInquiry.findByIdAndUpdate(
      req.params.id,
      updateData,
      { new: true, runValidators: true }
    );

    if (!inquiry) {
      return res.status(404).json({
        success: false,
        message: 'Inquiry not found'
      });
    }

    res.status(200).json({
      success: true,
      data: inquiry
    });
  } catch (error) {
    console.error('Update inquiry error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to update inquiry'
    });
  }
};

// @desc    Delete inquiry (admin)
// @route   DELETE /api/contact/:id
// @access  Admin
exports.deleteInquiry = async (req, res) => {
  try {
    if (!validInquiryId(req.params.id)) return invalidInquiryId(res);
    const inquiry = await ContactInquiry.findByIdAndDelete(req.params.id);

    if (!inquiry) {
      return res.status(404).json({
        success: false,
        message: 'Inquiry not found'
      });
    }

    res.status(200).json({
      success: true,
      message: 'Inquiry deleted successfully'
    });
  } catch (error) {
    console.error('Delete inquiry error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to delete inquiry'
    });
  }
};

// @desc    Mark inquiry as read (admin)
// @route   PATCH /api/contact/:id/read
// @access  Admin
exports.markAsRead = async (req, res) => {
  try {
    if (!validInquiryId(req.params.id)) return invalidInquiryId(res);
    const inquiry = await ContactInquiry.findByIdAndUpdate(
      req.params.id,
      { status: 'read' },
      { new: true }
    );

    if (!inquiry) {
      return res.status(404).json({
        success: false,
        message: 'Inquiry not found'
      });
    }

    res.status(200).json({
      success: true,
      data: inquiry
    });
  } catch (error) {
    console.error('Mark as read error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to update inquiry'
    });
  }
};
