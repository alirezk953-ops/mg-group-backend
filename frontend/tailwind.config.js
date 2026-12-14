/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        // Emerald & Forest Green Palette
        emerald: {
          950: '#022c22',
          900: '#064e3b',
          DEFAULT: '#064e3b',
        },
        // Champagne & Gold Accents
        gold: {
          500: '#f59e0b',
          600: '#d97706',
        },
        // High-Contrast Neutrals
        neutral: {
          50: '#fafaf9',
        }
      },
      fontFamily: {
        cairo: ['Cairo', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
