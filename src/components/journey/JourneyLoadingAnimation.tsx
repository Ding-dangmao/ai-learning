import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useI18n } from '@/i18n';

interface JourneyLoadingAnimationProps {
  message?: string;
  subMessage?: string;
}

const JourneyLoadingAnimation: React.FC<JourneyLoadingAnimationProps> = ({
  message,
  subMessage,
}) => {
  const { t } = useI18n();
  const L = t.loadingUi;
  const resolvedMessage = message ?? L.generatingJourney;
  const resolvedSubMessage = subMessage ?? L.mayTakeMoments;

  return (
    <AnimatePresence mode="wait">
      <motion.div
        key="loading"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.3, ease: "easeInOut" }}
        className="flex flex-col items-center justify-center min-h-[400px] py-12"
      >
        {/* Animated background elements */}
        <div className="absolute inset-0 overflow-hidden pointer-events-none">
          <motion.div
            animate={{
              scale: [1, 1.2, 1],
              opacity: [0.03, 0.06, 0.03],
            }}
            transition={{
              duration: 6,
              repeat: Infinity,
              ease: "easeInOut"
            }}
            className="absolute top-1/4 left-1/4 w-64 h-64 bg-gradient-to-br from-purple-400 to-pink-400 rounded-full blur-3xl"
          />
          <motion.div
            animate={{
              scale: [1.2, 1, 1.2],
              opacity: [0.03, 0.06, 0.03],
            }}
            transition={{
              duration: 6,
              repeat: Infinity,
              ease: "easeInOut",
              delay: 1
            }}
            className="absolute bottom-1/4 right-1/4 w-64 h-64 bg-gradient-to-br from-pink-400 to-purple-400 rounded-full blur-3xl"
          />
        </div>

        {/* Main content */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.5, ease: "easeOut" }}
          className="relative z-10 flex flex-col items-center"
        >
          {/* Animated TOPC全链路辅助学习 logo */}
          <motion.div
            className="mb-8 flex flex-col items-center"
            animate={{
              scale: [1, 1.05, 1],
              opacity: [0.7, 1, 0.7]
            }}
            transition={{
              duration: 2,
              repeat: Infinity,
              ease: "easeInOut"
            }}
          >
            <img
              src="/images/brand-logo.png"
              alt={t.common.brand}
              className="h-20 w-20 md:h-24 md:w-24 object-contain"
            />
            <span className="mt-3 text-xl md:text-2xl font-black bg-gradient-to-r from-[#1E4B8C] via-[#4FA3D9] to-[#F26A1B] bg-clip-text text-transparent tracking-tight">
              {t.common.brand}
            </span>
            <motion.span
              className="text-xs font-semibold text-gray-400 tracking-wide uppercase mt-2"
              animate={{
                opacity: [0.4, 0.7, 0.4]
              }}
              transition={{
                duration: 2,
                repeat: Infinity,
                ease: "easeInOut",
                delay: 0.3
              }}
            >
              {t.common.byEnterprise}
            </motion.span>
          </motion.div>

          {/* Loading message */}
          <motion.p
            initial={{ opacity: 0, y: 5 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.2, duration: 0.4 }}
            className="text-lg font-medium text-gray-800 text-center mb-2"
          >
            {resolvedMessage}
          </motion.p>

          {resolvedSubMessage && (
            <motion.p
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.3, duration: 0.4 }}
              className="text-sm text-gray-600 text-center mb-6"
            >
              {resolvedSubMessage}
            </motion.p>
          )}

          {/* Animated dots loader */}
          <div className="flex items-center gap-2">
            {[0, 1, 2].map((i) => (
              <motion.div
                key={i}
                animate={{
                  y: [0, -8, 0],
                  opacity: [0.5, 1, 0.5]
                }}
                transition={{
                  duration: 0.6,
                  repeat: Infinity,
                  ease: "easeInOut",
                  delay: i * 0.1
                }}
                className="w-3 h-3 bg-gradient-to-r from-purple-500 to-pink-500 rounded-full"
              />
            ))}
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
};

export default JourneyLoadingAnimation;
