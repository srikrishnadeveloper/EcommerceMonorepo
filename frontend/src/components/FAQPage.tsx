import React, { useState } from 'react';

interface FAQItem {
  id: number;
  question: string;
  answer: string;
}

interface FAQSection {
  title: string;
  items: FAQItem[];
}

interface FAQData {
  shopping: FAQSection;
  payment: FAQSection;
  returns: FAQSection;
}

interface AccordionSectionProps {
  sectionKey: keyof FAQData;
  section: FAQSection;
}

const FAQPage: React.FC = () => {
  const [expandedSection, setExpandedSection] = useState<number | null>(null);

  const faqData: FAQData = {
    shopping: {
      title: "Shopping Information",
      items: [
        {
          id: 1,
          question: "How much does shipping cost?",
          answer: "Shipping is free on orders above ₹500 (after any coupon discount). Orders below that threshold carry a flat ₹10 shipping fee. The exact amount is always shown in your order summary before you pay."
        },
        {
          id: 2,
          question: "How do I track my order?",
          answer: "Use the order tracking page with your order reference, or sign in to your account to see live status for every order — placed, confirmed, packed, shipped and delivered — as the store updates it."
        },
        {
          id: 3,
          question: "Do I need an account to place an order?",
          answer: "No. You can check out as a guest — you will receive a secure order-access link to view that order later. Creating an account keeps all your orders, addresses and wishlist in one place."
        },
        {
          id: 4,
          question: "Are the products fresh?",
          answer: "Yes. NutriNuts sells handpicked almonds, cashews, pistachios, dates and other dry fruits packed fresh for everyday nutrition. Stock availability is shown live on each product page — items that are out of stock cannot be ordered."
        }
      ]
    },
    payment: {
      title: "Payment Information",
      items: [
        {
          id: 5,
          question: "How do I pay for my order?",
          answer: "Payment is by UPI transfer. After you place an order, the payment page shows the store's UPI details. Send the exact order total from any UPI app and submit your payment reference — the store verifies the transfer manually and then confirms your order."
        },
        {
          id: 6,
          question: "Is online payment safe here?",
          answer: "Your payment never touches this website: the transfer happens entirely inside your own UPI app (GPay, PhonePe, Paytm, etc.). The store only records the reference you submit so it can match and verify your payment before dispatch."
        },
        {
          id: 7,
          question: "Can I apply a coupon to my order?",
          answer: "Yes. Enter the coupon code in the order summary at checkout and the discount is applied to your subtotal immediately — you will see the reduced total before paying. Invalid or expired coupons are refused with a clear message."
        }
      ]
    },
    returns: {
      title: "Returns & Exchanges",
      items: [
        {
          id: 8,
          question: "What is your refund policy?",
          answer: "Refund requests are considered when the item received is damaged, defective or significantly not as described, when delivery fails within the promised window due to a fault on our end, or when a duplicate charge was made for the same order. Requests must be submitted within 30 days of delivery — see the refund policy page for full terms."
        },
        {
          id: 9,
          question: "How do I request a refund?",
          answer: "Use the return-request form on your order tracking page — it attaches your order automatically — or contact the support team through the contact page with your order reference number, proof of purchase and clear documentation of the issue (photos help). Items that must be returned need to be sent back in their original condition and packaging."
        },
        {
          id: 10,
          question: "How long does a refund take?",
          answer: "Once a refund request is approved and any required return is received and inspected, the refund is processed within 7 to 14 business days. The time for it to reflect in your account depends on your bank or payment provider, and you will be notified when the refund has been initiated."
        },
        {
          id: 11,
          question: "Can I cancel my order?",
          answer: "Yes — while it is still pending, you can cancel it yourself from the order tracking page; stock is released back immediately. Cancellation closes once payment verification is in progress or the order moves into processing, because at that point work and money are already in motion. After dispatch, orders cannot be cancelled — the refund process applies instead."
        }
      ]
    }
  };

  const toggleSection = (id: number): void => {
    setExpandedSection(expandedSection === id ? null : id);
  };

  const AccordionSection: React.FC<AccordionSectionProps> = ({ sectionKey, section }) => (
    <div className="mb-8 lg:mb-12">
      <h2 className="text-xl lg:text-2xl xl:text-3xl font-semibold text-black mb-6 lg:mb-8">{section.title}</h2>
      <div className="space-y-4 lg:space-y-5">
        {section.items.map((item) => (
          <div key={item.id} className="border border-gray-200 rounded-lg lg:rounded-xl overflow-hidden">
            <button
              onClick={() => toggleSection(item.id)}
              aria-expanded={expandedSection === item.id}
              className="w-full px-6 lg:px-8 py-4 lg:py-5 text-left bg-white hover:bg-gray-50 transition-colors duration-200 flex justify-between items-center"
            >
              <span className="text-sm lg:text-base xl:text-lg font-medium text-black pr-4">
                {item.question}
              </span>
              <svg
                className={`w-5 h-5 lg:w-6 lg:h-6 text-gray-500 transition-transform duration-200 ${
                  expandedSection === item.id ? 'rotate-180' : ''
                }`}
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M19 9l-7 7-7-7"
                />
              </svg>
            </button>
            {expandedSection === item.id && (
              <div className="px-6 lg:px-8 pb-6 lg:pb-8 pt-2">
                <p className="text-sm lg:text-base xl:text-lg text-gray-600 leading-relaxed">
                  {item.answer}
                </p>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-white" style={{ fontFamily: "'Albert Sans', sans-serif" }}>
      {/* Page Header */}
      <div className="text-center py-12 lg:py-16 xl:py-20 px-4">
        <h1 className="text-4xl lg:text-5xl xl:text-[54px] font-bold text-black mb-2">FAQ</h1>
      </div>

      {/* Main Content Container */}
      <div className="max-w-3xl lg:max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 pb-16 lg:pb-24">
        {/* FAQ Accordions */}
        <AccordionSection sectionKey="shopping" section={faqData.shopping} />
        <AccordionSection sectionKey="payment" section={faqData.payment} />
        <AccordionSection sectionKey="returns" section={faqData.returns} />
      </div>
    </div>
  );
};

export default FAQPage;
