import { useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Header } from './components/Header';
import { QaBugReportPanel } from '@debug-agent';
import { ToastContainer } from './components/ToastContainer';
import { StoreProvider } from './context/StoreContext';
import { ToastProvider } from './context/ToastContext';
import { AttendeeView } from './views/AttendeeView';
import { BaristaView } from './views/BaristaView';

export function App() {
  const [qaPanelOpen, setQaPanelOpen] = useState(false);

  return (
    <BrowserRouter>
      <ToastProvider>
        <StoreProvider>
          <div className="min-h-screen bg-[#F5EDE4] text-[#2C1810]">
            <Header onOpenQaPanel={() => setQaPanelOpen(true)} />
            <ToastContainer />
            <QaBugReportPanel
              isOpen={qaPanelOpen}
              onClose={() => setQaPanelOpen(false)}
            />
            <Routes>
              <Route path="/" element={<Navigate to="/attendee" replace />} />
              <Route path="/attendee" element={<AttendeeView />} />
              <Route path="/barista" element={<BaristaView />} />
              <Route path="*" element={<Navigate to="/attendee" replace />} />
            </Routes>
          </div>
        </StoreProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}

export default App;
