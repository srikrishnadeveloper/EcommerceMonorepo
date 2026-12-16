const mongoose = require('mongoose');

const valueSchema = new mongoose.Schema({
  icon: { type: String, default: 'quality' }, // quality, customer, innovation
  title: { type: String, required: true },
  description: { type: String, required: true }
});

const statSchema = new mongoose.Schema({
  value: { type: String, required: true },
  label: { type: String, required: true }
});

const aboutUsSchema = new mongoose.Schema({
  // Hero Section
  heroTitle: { type: String, default: 'About Us' },
  
  // Our Story Section
  storyTitle: { type: String, default: 'Our Story' },
  storyParagraphs: [{ type: String }],
  storyImage: { type: String, default: '' },
  
  // Mission Section
  missionTitle: { type: String, default: 'Our Mission' },
  missionText: { type: String, default: '' },
  
  // Values Section
  valuesTitle: { type: String, default: 'Our Values' },
  values: [valueSchema],
  
  // Stats Section
  statsEnabled: { type: Boolean, default: true },
  stats: [statSchema],
  
  // CTA Section
  ctaTitle: { type: String, default: 'Ready to Start Shopping?' },
  ctaText: { type: String, default: '' },
  ctaButtonText: { type: String, default: 'Browse Products' },
  ctaButtonLink: { type: String, default: '/shop' },
  
  // Meta
  isActive: { type: Boolean, default: true }
}, {
  timestamps: true
});

// Ensure only one AboutUs document exists
aboutUsSchema.statics.getAboutUs = async function() {
  let aboutUs = await this.findOne();
  if (!aboutUs) {
    // Create default AboutUs content
    aboutUs = await this.create({
      heroTitle: 'About Us',
      storyTitle: 'Our Story',
      storyParagraphs: [
        'Our store began with a simple mission: to make premium quality products accessible to everyone. What started as a small online store has grown into a trusted destination for customers who care about quality.',
        'Our journey has been driven by our passion for quality and our commitment to customer satisfaction. We believe that everyone deserves access to the best products at fair prices.',
        'Today, we serve customers across the country, offering a carefully curated selection of products. Every product in our store is handpicked for quality and value.'
      ],
      storyImage: '',
      missionTitle: 'Our Mission',
      missionText: 'To empower our customers with quality products and exceptional service. We strive to be more than just a store – we aim to be a partner you can trust.',
      valuesTitle: 'Our Values',
      values: [
        { icon: 'quality', title: 'Quality First', description: 'We never compromise on quality. Every product undergoes rigorous testing before making it to our shelves.' },
        { icon: 'customer', title: 'Customer First', description: 'Your satisfaction is our priority. We go above and beyond to ensure an exceptional shopping experience.' },
        { icon: 'innovation', title: 'Always Improving', description: 'We constantly update our catalog and service based on what our customers need.' }
      ],
      statsEnabled: true,
      stats: [
        { value: '10K+', label: 'Happy Customers' },
        { value: '500+', label: 'Products' },
        { value: '50+', label: 'Brands' },
        { value: '24/7', label: 'Support' }
      ],
      ctaTitle: 'Ready to Start Shopping?',
      ctaText: 'Explore our wide range of products and discover why customers trust us for their everyday needs.',
      ctaButtonText: 'Browse Products',
      ctaButtonLink: '/shop'
    });
  }
  return aboutUs;
};

module.exports = mongoose.model('AboutUs', aboutUsSchema);
