const mongoose = require('mongoose');

const paymentSettingsSchema = new mongoose.Schema(
	{
		paymentMode: {
			type: String,
			enum: ['razorpay', 'manual_upi'],
			default: 'manual_upi'
		},
		upiSettings: {
			qrCodeImage: {
				type: String,
				default: ''
			},
			upiId: {
				type: String,
				default: ''
			},
			merchantName: {
				type: String,
				default: 'NutriNuts'
			},
			instructions: {
				type: String,
				default: 'Scan the QR code using any UPI app (Google Pay, PhonePe, Paytm, etc.) to make payment.'
			}
		},
		razorpayConfigured: {
			type: Boolean,
			default: false
		},
		updatedBy: {
			type: mongoose.Schema.Types.ObjectId,
			ref: 'User'
		}
	},
	{
		timestamps: true
	}
);

// Singleton helper to ensure settings document always exists
paymentSettingsSchema.statics.getSettings = async function () {
	let settings = await this.findOne();

	if (!settings) {
		settings = await this.create({
			paymentMode: 'manual_upi',
			upiSettings: {
				qrCodeImage: '',
				upiId: '',
				merchantName: 'NutriNuts',
				instructions: 'Scan the QR code using any UPI app (Google Pay, PhonePe, Paytm, etc.) to make payment.'
			},
			razorpayConfigured: false
		});
	}

	return settings;
};

module.exports = mongoose.model('PaymentSettings', paymentSettingsSchema);
