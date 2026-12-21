const sgMail = require('@sendgrid/mail');
const { withTimeout, isGatewayTimeout, GATEWAY_TIMEOUT_MS } = require('./withTimeout');

// Initialize SendGrid with API key
if (process.env.SENDGRID_API_KEY) {
  sgMail.setApiKey(process.env.SENDGRID_API_KEY);
}

// Basic email sending function using SendGrid
const sendEmail = async options => {
  if (!process.env.SENDGRID_API_KEY) {
    return { success: false, error: 'SENDGRID_API_KEY is not configured' };
  }

  try {
    const msg = {
      to: options.email || options.to,
      from: {
        email: process.env.EMAIL_FROM || 'srikrishnawebdeveloper@gmail.com',
        name: process.env.EMAIL_FROM_NAME || 'E-Commerce Store'
      },
      subject: options.subject,
      text: options.message,
      html: options.html
    };

    const response = await withTimeout(sgMail.send(msg), GATEWAY_TIMEOUT_MS, 'SendGrid send');
    console.log('Email sent successfully via SendGrid:', response[0].statusCode);
    return { success: true, messageId: response[0].headers['x-message-id'] };
  } catch (error) {
    console.error('SendGrid email sending failed:', error);
    if (error.response) {
      console.error('SendGrid error details:', error.response.body);
    }
    if (isGatewayTimeout(error)) {
      return {
        success: false,
        indeterminate: true,
        error: 'Email send outcome could not be verified; the message may still have been accepted by SendGrid'
      };
    }
    return { success: false, error: error.message };
  }
};

module.exports = {
  sendEmail
};