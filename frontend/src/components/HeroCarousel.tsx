import React, { useState, useEffect, useRef } from 'react';
import type { gsap as gsapType } from 'gsap';
import siteConfig from '../data/siteConfig.json';
// TypeScript: JSON import typed as any for hero config
const staticConfig: any = siteConfig;
import siteConfigService from '../services/siteConfigService';
import { getImageUrl } from '../utils/imageUrl';

// Vestibular safety: users who prefer reduced motion must not get GSAP
// entrance/hover animations — CSS media queries cannot reach JS-driven tweens.
const prefersReducedMotion = () =>
  typeof window !== 'undefined' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const HeroCarousel = () => {
  const [slides, setSlides] = useState<any[]>(staticConfig.hero?.slides || []);
  const [activeIndex, setActiveIndex] = useState(0);
  const [windowWidth, setWindowWidth] = useState(typeof window !== 'undefined' ? window.innerWidth : 1200);
  const slidesRef = useRef([]);
  const contentRef = useRef([]);
  const imageRef = useRef([]);
  const buttonRef = useRef(null);

  // GSAP Timeline for animations
  const tl = useRef(null);

  useEffect(() => {
    const handleResize = () => {
      setWindowWidth(window.innerWidth);
    };

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);
  
  // Fetch hero slides from backend on mount
  useEffect(() => {
    // Dedupe guard: the bundled static slides and the backend copy usually
    // carry identical content but different image path forms (/hero-1.webp
    // static vs /images/hero-1.webp backend). Swapping path-identical slides
    // re-downloads the same bytes through the second URL — double bandwidth
    // plus a visual flash on every first visit. Compare content with image
    // paths normalized to basenames and skip the swap when nothing changed.
    const basename = (p: string) => (p || '').split('/').pop() || '';
    const normalized = (list: any[]) =>
      JSON.stringify((list || []).map((s: any) => ({ ...s, image: basename(s.image) })));
    siteConfigService.getHero()
      .then(config => {
        if (Array.isArray(config.slides) && config.slides.length > 0) {
          setSlides(prev => (normalized(prev) === normalized(config.slides) ? prev : config.slides));
        }
      })
      .catch(() => {
        // Backend unreachable (cold start or outage): the bundled static
        // slides are already the initial state, so the hero still renders.
      });
  }, []);

  const gsapRef = useRef<typeof gsapType | null>(null);
  const [gsapReady, setGsapReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    import('gsap').then((mod) => {
      if (cancelled) return;
      gsapRef.current = mod.gsap;
      tl.current = mod.gsap.timeline();
      setGsapReady(true);
    });
    return () => { cancelled = true };
  }, []);

  useEffect(() => {
    if (!gsapReady) return;
    if (prefersReducedMotion()) {
      // No motion: apply only the layout-critical final states instantly.
      const gsap = gsapRef.current;
      if (gsap) {
        getVisibleSlides().forEach(({ index }) => {
          const el = slidesRef.current[index];
          if (el) gsap.set(el, { opacity: index === activeIndex ? 1 : 0.4 });
        });
      }
      return;
    }
    // Animate active slide content
    animateActiveSlide();
  }, [activeIndex, windowWidth, gsapReady]);

  const animateActiveSlide = () => {
    const gsap = gsapRef.current;
    if (gsap && tl.current) {
      tl.current.clear();
      
      // Get visible slides for current state
      const visibleSlides = getVisibleSlides();
      
      // Animate slide cards with position transitions
      visibleSlides.forEach(({ slide, index, position }) => {
        const slideElement = slidesRef.current[index];
        if (slideElement) {
          if (index === activeIndex) {
            // Active card: animate to center with full opacity and scale
            gsap.to(slideElement, {
              scale: 1,
              opacity: 1,
              duration: 0.8,
              ease: "power2.out"
            });
          } else {
            // Inactive cards: animate to side positions with reduced opacity and scale
            gsap.to(slideElement, {
              scale: 0.9,
              opacity: 0.4,
              duration: 0.8,
              ease: "power2.out"
            });
          }
        }
      });

      // Animate content elements for active slide
      const activeContent = contentRef.current[activeIndex];
      const activeImage = imageRef.current[activeIndex];
      
      if (activeContent) {
        const heading = activeContent.querySelector('h2');
        const subheading = activeContent.querySelector('p');
        const button = activeContent.querySelector('button');

        // Reset and animate heading
        if (heading) {
          gsap.fromTo(heading, 
            { y: 40, opacity: 0 },
            { y: 0, opacity: 1, duration: 0.8, ease: "power2.out", delay: 0.3 }
          );
        }

        // Reset and animate subheading
        if (subheading) {
          gsap.fromTo(subheading,
            { y: 30, opacity: 0 },
            { y: 0, opacity: 1, duration: 0.8, ease: "power2.out", delay: 0.5 }
          );
        }

        // Reset and animate button
        if (button) {
          gsap.fromTo(button,
            { y: 20, opacity: 0 },
            { y: 0, opacity: 1, duration: 0.8, ease: "power2.out", delay: 0.7 }
          );
        }
      }

      // Animate image
      if (activeImage) {
        gsap.fromTo(activeImage,
          { y: 30, opacity: 0 },
          { y: 0, opacity: 1, duration: 0.8, ease: "power2.out", delay: 0.9 }
        );
      }
    }
  };

  const prevSlide = () => {
    // Add a smooth transition animation before changing slides
    const gsap = gsapRef.current;
    if (!gsap || prefersReducedMotion()) {
      setActiveIndex((prev) => (prev === 0 ? slides.length - 1 : prev - 1));
      return;
    }
    const visibleSlides = getVisibleSlides();
    const visibleElements = visibleSlides.map(({ index }) => slidesRef.current[index]).filter(Boolean);
    
    gsap.to(visibleElements, {
      x: 20,
      duration: 0.15,
      ease: "power2.out",
      onComplete: () => {
        setActiveIndex((prev) => (prev === 0 ? slides.length - 1 : prev - 1));
        gsap.to(visibleElements, {
          x: 0,
          duration: 0.15,
          ease: "power2.out"
        });
      }
    });
  };

  const nextSlide = () => {
    // Add a smooth transition animation before changing slides
    const gsap = gsapRef.current;
    if (!gsap || prefersReducedMotion()) {
      setActiveIndex((prev) => (prev === slides.length - 1 ? 0 : prev + 1));
      return;
    }
    const visibleSlides = getVisibleSlides();
    const visibleElements = visibleSlides.map(({ index }) => slidesRef.current[index]).filter(Boolean);
    
    gsap.to(visibleElements, {
      x: -20,
      duration: 0.15,
      ease: "power2.out",
      onComplete: () => {
        setActiveIndex((prev) => (prev === slides.length - 1 ? 0 : prev + 1));
        gsap.to(visibleElements, {
          x: 0,
          duration: 0.15,
          ease: "power2.out"
        });
      }
    });
  };

  const getSlideClass = (index) => {
    const baseClass = "relative flex flex-col items-center justify-center bg-[#f5f5f7] rounded-2xl";
    const sizeClass = index === activeIndex ? "carousel-card-active" : "carousel-card-inactive";
    
    if (index === activeIndex) {
      return `${baseClass} ${sizeClass} z-20`;
    } else {
      return `${baseClass} ${sizeClass} z-10`;
    }
  };

  const getSlideStyle = (index) => {
    const isMobile = windowWidth <= 768;
    const isTablet = windowWidth > 768 && windowWidth <= 1024;
    
    // Base styles for all cards
    const baseStyle = {
      fontFamily: "'Albert Sans', sans-serif",
      boxSizing: 'border-box' as const,
      transition: 'all 0.3s ease'
    };

    // For active card, full size and centered
    if (index === activeIndex) {
      return {
        ...baseStyle,
        width: isMobile ? 'min(300px, calc(100vw - 40px))' : isTablet ? '450px' : '600px',
        height: isMobile ? '350px' : isTablet ? '450px' : '500px',
        zIndex: 20,
        marginLeft: '0',
        marginRight: '0'
      };
    }

    // For inactive cards, show only tips with negative margins
    const visibleSlides = getVisibleSlides();
    const currentSlide = visibleSlides.find(slide => slide.index === index);
    
    if (currentSlide?.position === 'left') {
      // Left card: show only right tip
      return {
        ...baseStyle,
        width: isMobile ? 'min(300px, calc(100vw - 40px))' : isTablet ? '450px' : '600px',
        height: isMobile ? '350px' : isTablet ? '450px' : '500px',
        zIndex: 10,
        marginLeft: isMobile ? '-220px' : isTablet ? '-350px' : '-480px',
        marginRight: isMobile ? '20px' : isTablet ? '30px' : '40px'
      };
    } else if (currentSlide?.position === 'right') {
      // Right card: show only left tip
      return {
        ...baseStyle,
        width: isMobile ? 'min(300px, calc(100vw - 40px))' : isTablet ? '450px' : '600px',
        height: isMobile ? '350px' : isTablet ? '450px' : '500px',
        zIndex: 10,
        marginLeft: isMobile ? '20px' : isTablet ? '30px' : '40px',
        marginRight: isMobile ? '-220px' : isTablet ? '-350px' : '-480px'
      };
    }

    return baseStyle;
  };

  const getVisibleSlides = () => {
    const total = slides.length;
    
    // Return empty array if no slides available
    if (total === 0) {
      return [];
    }
    
    // Fewer than 3 slides cannot populate left+center+right with distinct
    // content: total=1 triplicated the same slide side-by-side and total=2
    // doubled the neighbor (verified live in the storefront 2026-12-23). The
    // side-preview aesthetic only exists for 3+ — small configurations render
    // the active slide alone, and rotation still cycles content through it.
    if (total < 3) {
      return [{ slide: slides[activeIndex], index: activeIndex, position: 'center' }];
    }

    const prev = (activeIndex - 1 + total) % total;
    const next = (activeIndex + 1) % total;

    return [
      { slide: slides[prev], index: prev, position: 'left' },
      { slide: slides[activeIndex], index: activeIndex, position: 'center' },
      { slide: slides[next], index: next, position: 'right' }
    ];
  };

  return (
    <section role="region" aria-label="Product showcase carousel" data-testid="hero-carousel" className="relative flex justify-center items-start w-full overflow-hidden min-h-[500px] sm:min-h-[600px] lg:min-h-[800px] bg-white pt-0 pb-8">
      {/* Left Arrow */}
      <button
        className="absolute left-2 sm:left-8 top-1/2 -translate-y-1/2 z-30 bg-white hover:bg-black text-black hover:text-white transition-all duration-300 rounded-full shadow-lg w-10 h-10 sm:w-14 sm:h-14 flex items-center justify-center group"
        onClick={(e) => {
          prevSlide();
          if (!prefersReducedMotion()) gsap.to(e.currentTarget, { scale: 0.9, duration: 0.1, yoyo: true, repeat: 1 });
        }}
        aria-label="Previous slide"
      >
        <svg 
          width="16" 
          height="16" 
          viewBox="0 0 24 24" 
          fill="none" 
          stroke="currentColor" 
          strokeWidth="2.5" 
          strokeLinecap="round" 
          strokeLinejoin="round"
          className="sm:w-5 sm:h-5"
        >
          <path d="m15 18-6-6 6-6"/>
        </svg>
      </button>

      {/* Slides Container */}
      <div className="flex items-start justify-center relative w-full overflow-hidden px-4 sm:px-8">
        {slides.length === 0 ? (
          <div className="relative flex flex-col items-center justify-center bg-[#f5f5f7] rounded-2xl min-h-[400px] w-full max-w-4xl px-6 text-center">
            <p className="text-gray-700 text-xl font-medium mb-2">Premium Quality Nuts &amp; Dry Fruits</p>
            <p className="text-gray-500 text-sm">Explore the collection while the showcase loads.</p>
            <a href="/products" className="mt-4 text-sm bg-black text-white px-5 py-2 rounded-full hover:bg-gray-800">Shop Now</a>
          </div>
        ) : (
          getVisibleSlides().map(({ slide, index, position }) => {
            const imageUrl = slide.image ? getImageUrl(slide.image) : null;
            
            return (
          <div
            key={`${slide.id}-${index}-${position}`}
            ref={el => { slidesRef.current[index] = el; }}
            className={getSlideClass(index)}
            style={{
              ...getSlideStyle(index),
              backgroundImage: slide.image ? `url("${imageUrl}")` : 'none',
              backgroundSize: 'cover',
              backgroundRepeat: 'no-repeat',
              backgroundPosition: 'center center',
              boxShadow: 'inset 0 0 40px rgba(0, 0, 0, 0.2)'
            } as React.CSSProperties}
          >
            {/* Content Section - Overlaid on background */}
            <div 
              ref={el => { contentRef.current[index] = el; }}
              className="flex flex-col items-center text-center px-4 sm:px-8 lg:px-16 py-4 sm:py-8 relative z-10 w-[70%] sm:w-full mx-auto h-full justify-start pt-16 sm:pt-16"
            >
              {/* Main Heading */}
              <h2 
                className={`font-normal mb-3 sm:mb-6 leading-tight ${
                  index === activeIndex 
                    ? 'text-[28px] sm:text-[40px] lg:text-[56px]' 
                    : 'text-[20px] sm:text-[30px] lg:text-[40px]'
                }`}
                style={{ color: slide.textColor || '#000000' }}
              >
                {(slide.heading || '').split('\n').map((line, lineIndex) => (
                  <React.Fragment key={lineIndex}>
                    {line}
                    {lineIndex < (slide.heading || '').split('\n').length - 1 && <br />}
                  </React.Fragment>
                ))}
              </h2>
              
              {/* Subheading - Now visible on mobile */}
              {(slide.subheading || '').trim() && (
              <p
                className={`mb-3 sm:mb-6 max-w-xs sm:max-w-md ${
                  index === activeIndex 
                    ? 'text-[12px] sm:text-[16px] lg:text-[20px]' 
                    : 'text-[10px] sm:text-[14px] lg:text-[16px]'
                }`}
                style={{ color: slide.textColor || '#000000' }}
              >
                {slide.subheading}
              </p>
              )}
              
              {/* Button - only show on active slide */}
              {index === activeIndex && (slide.button || '').trim() && (
                <a
                  href={slide.buttonLink || '/products'}
                  ref={buttonRef}
                  style={{ 
                    marginTop: '30px',
                    borderColor: slide.textColor || '#000000',
                    color: slide.textColor || '#000000'
                  }}
                  className="inline-flex items-center border-2 px-4 sm:px-8 py-2 sm:py-3 rounded-full text-sm sm:text-lg font-medium transition-all duration-300 hover:bg-black hover:!text-white group"
                >
                  {slide.button}
                  <svg
                    width="12"
                    height="12"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="ml-2 transition-transform group-hover:translate-x-1 sm:w-4 sm:h-4"
                  >
                    <path d="m9 18 6-6-6-6"/>
                  </svg>
                </a>
              )}
            </div>
            
            {/* Hidden image ref for GSAP animations */}
            {slide.image && (
              <img 
                ref={el => { imageRef.current[index] = el; }}
                src={getImageUrl(slide.image)} 
                alt={slide.heading}
                className="hidden"
                loading="eager"
                decoding="async"
                fetchPriority={index === activeIndex ? 'high' : 'low'}
              />
            )}
          </div>
            );
          })
        )}
      </div>

      {/* Right Arrow */}
      <button
        className="absolute right-2 sm:right-8 top-1/2 -translate-y-1/2 z-30 bg-white hover:bg-black text-black hover:text-white transition-all duration-300 rounded-full shadow-lg w-10 h-10 sm:w-14 sm:h-14 flex items-center justify-center group"
        onClick={(e) => {
          nextSlide();
          if (!prefersReducedMotion()) gsap.to(e.currentTarget, { scale: 0.9, duration: 0.1, yoyo: true, repeat: 1 });
        }}
        aria-label="Next slide"
      >
        <svg 
          width="16" 
          height="16" 
          viewBox="0 0 24 24" 
          fill="none" 
          stroke="currentColor" 
          strokeWidth="2.5" 
          strokeLinecap="round" 
          strokeLinejoin="round"
          className="sm:w-5 sm:h-5"
        >
          <path d="m9 18 6-6-6-6"/>
        </svg>
      </button>
    </section>
  );
};

export default HeroCarousel;