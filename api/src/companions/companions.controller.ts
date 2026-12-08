import { Controller, Get, NotFoundException, Param } from '@nestjs/common';
import { CompanionsService } from './companions.service';

@Controller('companions')
export class CompanionsController {
  constructor(private readonly companionsService: CompanionsService) {}

  @Get()
  async list() {
    const companions = await this.companionsService.findAllPublic();
    return { companions };
  }

  @Get(':id')
  async get(@Param('id') id: string) {
    const companion = await this.companionsService.findCardById(id);
    if (!companion) {
      throw new NotFoundException('Companion not found');
    }
    return { companion };
  }
}
