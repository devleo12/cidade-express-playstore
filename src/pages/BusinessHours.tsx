"use client";

import { useState, useEffect, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Store, Calendar } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import BusinessHoursEditor from "@/components/BusinessHoursEditor";
import { companyService, Company } from "@/services";
import { toast } from "sonner";
import { businessHoursForWeek, type WeeklyHours } from "@/lib/businessHours";

export default function BusinessHours() {
  const navigate = useNavigate();
  const [company, setCompany] = useState<Company | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isSavingStatus, setIsSavingStatus] = useState(false);

  useEffect(() => {
    loadCompany();
  }, []);

  const loadCompany = async () => {
    setIsLoading(true);
    try {
      const companies = await companyService.getMyCompany();
      if (companies.length > 0) {
        setCompany(companies[0]);
      }
    } catch (error) {
      console.error("Erro ao carregar empresa:", error);
      toast.error("Erro ao carregar dados da empresa");
    } finally {
      setIsLoading(false);
    }
  };

  const week = useMemo(() => company ? businessHoursForWeek(company) ?? {} : {}, [company]);

  const handleSaveHours = async (weeklyHours: WeeklyHours) => {
    if (!company) return;
    
    setIsSaving(true);
    try {
      await companyService.update(company.id, { weeklyHours });
      toast.success("Horários salvos com sucesso!");
      loadCompany();
    } catch (error: any) {
      console.error("Erro ao salvar horários:", error);
      toast.error(error.message || "Erro ao salvar horários");
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleOpen = async (isOpen: boolean) => {
    if (!company) return;
    
    setIsSavingStatus(true);
    try {
      await companyService.update(company.id, {
        isOpen: isOpen,
      });
      toast.success(isOpen ? "Loja aberta!" : "Loja fechada!");
      loadCompany();
    } catch (error: any) {
      console.error("Erro ao alterar status:", error);
      toast.error(error.message || "Erro ao alterar status");
    } finally {
      setIsSavingStatus(false);
    }
  };

  if (isLoading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }

  if (!company) {
    return (
      <div className="container flex min-h-[50vh] flex-col items-center justify-center py-8">
        <Store className="mb-4 h-12 w-12 text-muted-foreground" />
        <p className="mb-4 text-center text-muted-foreground">
          Você não tem uma empresa cadastrada
        </p>
        <Button onClick={() => navigate("/")}>Voltar ao início</Button>
      </div>
    );
  }

  const isCurrentlyOpen = company.isCurrentlyOpen;

  return (
    <div className="container py-4">
      <button
        onClick={() => navigate(-1)}
        className="mb-4 flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" />
        Voltar
      </button>

      <h1 className="mb-6 font-display text-xl font-bold text-foreground">
        Horário de Funcionamento
      </h1>

      {/* Status atual */}
      <Card className="mb-4">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center justify-between text-base">
            <span>Status da Loja</span>
            <div className="flex items-center gap-2">
              <span
                className={`text-sm font-medium ${
                  isCurrentlyOpen ? "text-success" : "text-destructive"
                }
                `}
              >
                {isCurrentlyOpen ? "Aberta" : "Fechada"}
              </span>
              <Switch
                checked={company.isOpen}
                onCheckedChange={handleToggleOpen}
                disabled={isSavingStatus}
              />
            </div>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {company.isOpen && isCurrentlyOpen ? (
            <p className="text-sm text-muted-foreground">
              Sua loja está recebendo pedidos normalmente.
            </p>
          ) : company.isOpen && !isCurrentlyOpen ? (
            <p className="text-sm text-destructive">
              A loja está aberta mas fora do horário de funcionamento.
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">
              Você fechou a loja manualmente. Os clientes não podem fazer pedidos.
            </p>
          )}
        </CardContent>
      </Card>

      {/* Editor de horários */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Calendar className="h-4 w-4" />
            Configurar Horários
          </CardTitle>
        </CardHeader>
        <CardContent>
          <BusinessHoursEditor
            week={week}
            onSave={handleSaveHours}
            isLoading={isSaving}
          />
        </CardContent>
      </Card>
    </div>
  );
}
